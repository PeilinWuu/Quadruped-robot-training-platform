"""Reduced solid-phase model, SI units. Not an FDS replacement.

Independent normal conduction columns + lateral top-layer conduction; first-order
Arrhenius pyrolysis, finite wood/moisture mass, inert char, gas ignition hysteresis.
Gas heat return is a bounded spatial closure, NOT sampled from Houdini temperature.
"""
import numpy as np
from scipy.ndimage import gaussian_filter

SIGMA = 5.670374419e-8
R = 8.314462618

class SolidModel:
    def __init__(self, config, surface):
        self.c, self.s = config, surface
        if config.get('combustionMode','legacy') not in ['legacy','external-gas']:
            raise ValueError('Unknown combustion mode')
        self.p = dict(config['material'])
        self.p.setdefault('sootYield',.015)
        # Layer-specific properties allow a cover, optional barrier and foam to
        # exchange heat without pretending the whole cushion is one material.
        layerSpecs=self.p.get('layerMaterials')
        if layerSpecs:
            if len(layerSpecs)!=len(self.p['layers']):raise ValueError('One material per thermal layer required')
            for key in ['density','cp','conductivity','charConductivity','charYield','moistureRatio','arrheniusA','activationEnergy','pyrolysisHeat','heatOfCombustion','combustionEfficiency','sootYield']:
                self.p[key]=np.asarray([layer.get(key,self.p[key]) for layer in layerSpecs],dtype=float)
        reactive=np.asarray([layer.get('reactiveFraction',1.) for layer in layerSpecs]) if layerSpecs else 1.
        self.dx = config['cellSize']
        self.dz = np.asarray(self.p['layers'])
        self.heatIntegration = config.get('heatIntegration','explicit')
        self.thermalGeometry = config.get('thermalGeometry','fixed')
        if self.heatIntegration not in ['explicit','implicit'] or self.thermalGeometry not in ['fixed','mass-volume']:
            raise ValueError('Unknown heat integration or thermal geometry')
        if self.thermalGeometry == 'mass-volume' and self.heatIntegration != 'implicit':
            raise ValueError('Contracting layers require implicit heat integration')
        self.residueDensity = np.broadcast_to(config.get('residueDensity',self.p['density']),self.dz.shape).astype(float)
        if np.any(~np.isfinite(self.residueDensity)) or np.any(self.residueDensity<=0):
            raise ValueError('Positive finite residue density required')
        if np.any(self.dz<=0) or self.dx<=0 or np.any(np.asarray(self.p['density'])<=0) or np.any(np.asarray(self.p['cp'])<=0):
            raise ValueError('Cell dimensions, density and heat capacity must be positive')
        if np.any(np.asarray(self.p['charYield'])<0) or np.any(np.asarray(self.p['charYield'])>=1) or not 0<=config['feedbackFraction']<=1:
            raise ValueError('Char yield / heat return fraction out of range')
        if np.any(np.asarray(self.p['moistureRatio'])<0) or np.any(reactive<0) or np.any(reactive>1):
            raise ValueError('Moisture mass ratio must be nonnegative')
        self.mask = surface['present'].astype(bool)
        self.area = np.broadcast_to(surface.get('area',self.dx**2),self.mask.shape)
        self.fuelmask = surface['combustible'].astype(bool)
        shape = (*self.mask.shape,len(self.dz))
        self.T = np.full(shape,config['ambientK'])
        self.initial = self.p['density']*self.dz*np.ones(shape)*self.fuelmask[...,None]*reactive
        self.wood = self.initial.copy()
        self.char = np.zeros(shape)
        self.water = self.wood*self.p['moistureRatio']
        # Noncombustible cells retain heat capacity but never release fuel.
        self.inert = self.p['density']*self.dz*(self.mask[...,None]-self.fuelmask[...,None]*reactive)
        self.burning = np.zeros(self.mask.shape,bool)
        self.flux = np.zeros(self.mask.shape)
        self.hrr = np.zeros(self.mask.shape)
        self.sootFlux = np.zeros(self.mask.shape)
        self.gas = self.vapor = 0.0
        self.time = 0.0
        self.initialMass = float(((self.wood+self.water+self.inert)*self.area[...,None]).sum())
        self.energyLedger = 0.0
        self.maxEnergyError = 0.0
        self.energyTerms = {}
        self.lastRates = {}
        self.cumulativeGas = np.zeros(self.mask.shape)
        self.firstIgnition = np.full(self.mask.shape,-1.)

    def capacity(self):
        return (self.wood+self.char+self.inert)*self.p['cp']+self.water*4184.

    def thickness(self):
        if self.thermalGeometry == 'fixed':
            return np.broadcast_to(self.dz,self.T.shape)
        # Dry condensed mass / constituent density; pore water does not add an
        # independent bulk volume. Inert barriers retain their original volume.
        thickness=(self.wood+self.inert)/self.p['density']+self.char/self.residueDensity
        if np.any(thickness[self.mask]<=0):
            raise ValueError('Zero-residue layers require a conservative remesher')
        return np.where(self.mask[...,None],thickness,self.dz)

    def step(self, dt, external_flux=None, heat_feedback=None, pilot_flux=None, surface_conduction=None, back_flux=0.):
        if not np.isfinite(dt) or dt<=0:
            raise ValueError('Positive finite timestep required')
        c,p=self.c,self.p
        Ta=c['ambientK']
        capacity=self.capacity()
        energy=capacity*(self.T-Ta)
        k=p['conductivity']*np.ones_like(self.T)
        charFraction=self.char/np.maximum(self.wood+self.char,1e-12)
        k+=(p['charConductivity']-p['conductivity'])*charFraction
        # Conservative fluxes through internal faces; insulated nonexistent cells.
        q=np.zeros_like(self.T)
        dz=self.thickness()
        conductance=1/(dz[...,:-1]/(2*k[...,:-1])+dz[...,1:]/(2*k[...,1:]))
        f=conductance*(self.T[...,1:]-self.T[...,:-1])
        q[...,:-1]+=f; q[...,1:]-=f
        for axis in (() if self.s.get('pointCloud',False) else (0,1)):
            left=[slice(None)]*2; right=left.copy()
            left[axis]=slice(None,-1); right[axis]=slice(1,None)
            left,right=tuple(left),tuple(right)
            connected=self.mask[left]&self.mask[right]
            connected &= np.abs(self.s['height'][left]-self.s['height'][right])<self.dx
            kface=2*k[...,0][left]*k[...,0][right]/(k[...,0][left]+k[...,0][right])
            flux=kface*self.dz[0]/self.dx**2*(self.T[...,0][right]-self.T[...,0][left])*connected
            q[...,0][left]+=flux; q[...,0][right]-=flux
        feedback=np.minimum(c['maxFeedbackWm2'],c['feedbackFraction']*gaussian_filter(self.hrr,c['feedbackLength']/self.dx,mode='constant'))
        if heat_feedback is not None:
            feedback=np.broadcast_to(heat_feedback,self.mask.shape)
        pilot=c['pilot']
        pilotMask=((self.s['x']-pilot['positionXZ'][0])**2+(self.s['z']-pilot['positionXZ'][1])**2<=pilot['radius']**2)&self.mask
        pilotFlux=pilotMask*pilot['fluxWm2']*(self.time<pilot['duration'])
        if pilot_flux is not None:
            pilotFlux=np.broadcast_to(pilot_flux,self.mask.shape)
        incoming=feedback+pilotFlux if external_flux is None else np.broadcast_to(external_flux,self.mask.shape)
        topConvection=c['convection']*(self.T[...,0]-Ta)
        topRadiation=p['emissivity']*SIGMA*(self.T[...,0]**4-Ta**4)
        topLoss=topConvection+topRadiation
        bottomLoss=c.get('backConvection',c['convection'])*(self.T[...,-1]-Ta)
        bottomLoss+=c.get('backEmissivity',0.)*SIGMA*(self.T[...,-1]**4-Ta**4)
        boundary=(incoming+back_flux-topLoss-bottomLoss)*self.mask
        q[...,0]+=(incoming-topLoss)*self.mask
        q[...,-1]+=(back_flux-bottomLoss)*self.mask
        if surface_conduction is not None:
            q[...,0]+=np.broadcast_to(surface_conduction,self.mask.shape)
        q*=self.mask[...,None]
        energy+=q*dt
        if self.heatIntegration == 'implicit':
            if not self.s.get('pointCloud',False):
                raise ValueError('Implicit column mode expects explicit mesh lateral flux')
            from solid_heat import advance
            lateral=0. if surface_conduction is None else np.broadcast_to(surface_conduction,self.mask.shape)
            energy,topConvection,topRadiation,bottomLoss=advance(
                self.T,capacity,conductance,dt,Ta,incoming,c['convection'],
                c.get('backConvection',c['convection']),p['emissivity'],self.mask,lateral,back_flux,c.get('backEmissivity',0.))
            topLoss=topConvection+topRadiation
            boundary=(incoming+back_flux-topLoss-bottomLoss)*self.mask
        temp=Ta+energy/np.maximum(capacity,1e-9)
        if np.any(temp[self.mask]<Ta-1) or np.any(temp[self.mask]>2500):
            raise ValueError(f'Unstable heat step at {self.time}: {temp[self.mask].min()}..{temp[self.mask].max()}; reduce dt')
        # Water boils using available sensible energy, with an exact latent sink.
        excess=np.maximum(temp-373.15,0)
        boil=np.minimum(self.water,excess*capacity/(2257000.+4184.*excess))
        boilLoss=boil*(2257000.+4184.*(temp-Ta))
        energy-=boilLoss
        self.water-=boil
        capacity=self.capacity()
        temp=Ta+energy/np.maximum(capacity,1e-9)
        rate=p['arrheniusA']*np.exp(-p['activationEnergy']/(R*np.maximum(temp,1.)))
        reacted=self.wood*(-np.expm1(-rate*dt))
        reacted=np.minimum(reacted,np.maximum(temp-Ta,0)*capacity/(p['pyrolysisHeat']+(1-p['charYield'])*p['cp']*np.maximum(temp-Ta,0)))
        gas=reacted*(1-p['charYield'])
        reactionLoss=reacted*p['pyrolysisHeat']+gas*p['cp']*(temp-Ta)
        energy-=reactionLoss
        self.wood-=reacted; self.char+=reacted*p['charYield']
        self.T=Ta+energy/np.maximum(self.capacity(),1e-9)
        self.T[~self.mask]=Ta
        self.flux=gas.sum(axis=-1)/dt
        # Release is independent of combustion. These are increments per m²,
        # not rates; enthalpy includes vapor latent heat relative to liquid water.
        self.releasedGasByLayer=gas
        self.releasedVapor=boil.sum(axis=-1)
        self.releasedEnthalpy=(gas*p['cp']*(temp-Ta)+boilLoss).sum(axis=-1)
        # Retain the historical closure for matched regression/sensitivity only.
        gates=c.get('legacyGates',{})
        ignitionTemperature=np.maximum(self.T[...,0],self.T[...,-1]) if c.get('twoSidedIgnition',False) else self.T[...,0]
        lit=(ignitionTemperature>gates.get('ignitionK',570))&(self.flux>gates.get('ignitionFlux',.00035))&((pilotFlux>0)|(feedback>1000))
        self.burning=(lit|(self.burning&(ignitionTemperature>gates.get('holdK',510))&(self.flux>gates.get('holdFlux',.0001))))&self.fuelmask
        if c.get('combustionMode','legacy')=='external-gas':self.burning[:]=False
        self.hrr=(gas*p['heatOfCombustion']*p['combustionEfficiency']).sum(axis=-1)/dt*self.burning
        # Soot is a fraction of the released mass, not an additional mass sink.
        self.sootFlux=(gas*p['sootYield']).sum(axis=-1)/dt*self.burning
        self.firstIgnition[(self.firstIgnition<0)&self.burning]=self.time+dt
        self.cumulativeGas+=gas.sum(axis=-1)
        self.gas+=float((gas*self.area[...,None]).sum())
        self.vapor+=float((boil*self.area[...,None]).sum())
        lateral=0 if surface_conduction is None else np.broadcast_to(surface_conduction,self.mask.shape)
        self.energyLedger+=float(((boundary+lateral)*self.area).sum()*dt-((boilLoss+reactionLoss)*self.area[...,None]).sum())
        stored=float((self.capacity()*(self.T-Ta)*self.area[...,None]).sum())
        self.maxEnergyError=max(self.maxEnergyError,abs(stored-self.energyLedger))
        if c.get('diagnosticsEnabled',False):
            integrate=lambda value:float((np.broadcast_to(value,self.mask.shape)*self.mask*self.area).sum())
            layerSum=lambda value:float((value*self.area[...,None]).sum())
            # Positive input terms and positive loss terms, all in watts. The
            # separate ledger closes sensible energy, not a room gas balance.
            self.lastRates=dict(externalW=integrate(pilotFlux if external_flux is None else incoming)+integrate(back_flux),
                feedbackW=integrate(feedback if external_flux is None else 0),
                topConvectionW=integrate(topConvection),topRadiationW=integrate(topRadiation),
                topLossW=integrate(topLoss),backLossW=integrate(bottomLoss),
                lateralW=integrate(lateral),waterLossW=layerSum(boilLoss)/dt,
                reactionLossW=layerSum(reactionLoss)/dt,
                pyrolysisLossW=layerSum(reacted*p['pyrolysisHeat'])/dt,
                gasSensibleLossW=layerSum(gas*p['cp']*(temp-Ta))/dt,
                hrrW=integrate(self.hrr),gasRateKgS=integrate(self.flux))
            for name,value in self.lastRates.items():
                if name.endswith('W'):self.energyTerms[name[:-1]+'J']=self.energyTerms.get(name[:-1]+'J',0.)+value*dt
            self.diagnosticStoredJ=stored
        self.time+=dt
        return dict(feedback=feedback, incoming=incoming)

    def summary(self):
        mass=float(((self.wood+self.char+self.water+self.inert)*self.area[...,None]).sum())
        return dict(time=self.time,woodKg=float((self.wood*self.area[...,None]).sum()),
            charKg=float((self.char*self.area[...,None]).sum()),waterKg=float((self.water*self.area[...,None]).sum()),
            gasKg=self.gas,vaporKg=self.vapor,massErrorKg=mass+self.gas+self.vapor-self.initialMass,
            hrrW=float((self.hrr*self.area).sum()),burningAreaM2=float((self.burning*self.area).sum()),
            reactedAreaM2=float((((self.cumulativeGas>0.02)&self.fuelmask)*self.area).sum()),
            maxTemperatureK=float(self.T.max()),maxEnergyBalanceErrorJ=self.maxEnergyError)
