"""Many material-bearing scene objects, with bounded inter-object heat transfer."""
import copy
import json
from pathlib import Path
import numpy as np
from scipy.sparse import load_npz
from solid_model import SolidModel
from material_hypotheses import layered_seats
from surface_feedback import replace_local_return, seat_pilot

def materials(base):
    wood=copy.deepcopy(base['material']);wood['layers']=[.001,.002,.003,.004]
    wood['name']='wood effective 10 mm exposed thermal depth; assumed'
    fabric=copy.deepcopy(wood)
    fabric.update(name='thin dry fabric effective layer; assumed',density=180.,cp=1400.,conductivity=.06,
        charConductivity=.04,layers=[.0005,.0005,.001],moistureRatio=.03,charYield=.12,
        pyrolysisHeat=200000.,activationEnergy=110000.,arrheniusA=3e7,heatOfCombustion=18000000.)
    upholstery=copy.deepcopy(fabric)
    upholstery.update(name='assumed padded seat effective combustible fill; NOT identified polymer',
        density=45.,cp=1400.,conductivity=.045,charConductivity=.03,
        layers=[.002,.004,.008,.012,.014],charYield=.08,moistureRatio=.02,
        activationEnergy=120000.,arrheniusA=1e8,pyrolysisHeat=400000.,heatOfCombustion=24000000.)
    return {'wood':wood,'fabric':fabric,'upholstery':upholstery,**layered_seats(wood)}

class SceneModel:
    def __init__(self,config,surface,heat,objects):
        self.c,self.s,self.heat=config,surface,heat.copy().tocsr()
        self.p=surface['position'];self.area=surface['area'];self.owner=surface['owner']
        self.N=len(self.area);self.time=0.;self.events=[]
        if config.get('surfaceFeedbackRadius',0)>0:
            self.heat=replace_local_return(self.heat,surface,config['localReturnFraction'],config['surfaceFeedbackRadius'],config.get('contactReturnShare',0.),config.get('contactReturnRadius',.12))
        base=json.loads(Path(__file__).with_name('solid_config.json').read_text())
        self.materials=materials(base)
        if config.get('seatParameterHypothesis'):
            from flammability_hypotheses import apply
            self.materials['flammable_foam']=apply(self.materials['textile_foam'],config['seatParameterHypothesis'],config.get('seatLayerMm'))
        lookup={o['id']:o for o in objects}
        self.material=np.array(['wood']*self.N,dtype='<U16')
        # An object-wide fabric prediction does NOT turn its wooden legs into fabric.
        hyp=config['upholsteredSeatHypothesis']
        seat=np.isin(self.owner,hyp['instances'])&(self.p[:,1]>=hyp['height'][0])&(self.p[:,1]<=hyp['height'][1])&(surface['normal'][:,1]>=hyp['normalYMin'])
        self.material[seat]=hyp.get('material','fabric')
        for owner,material in config.get('materialOverrides',{}).items():
            if material not in [*self.materials,'inert']:raise ValueError('Unknown material override')
            self.material[self.owner==int(owner)]=material
        self.groups=[]
        for material in np.unique(self.material):
            ids=np.flatnonzero(self.material==material);c=copy.deepcopy(base)
            c['material']=copy.deepcopy(self.materials.get(material,self.materials['wood']))
            numerics=config.get('materialNumerics',{}).get(material,{})
            allowed={'heatIntegration','thermalGeometry','residueDensity','diagnosticsEnabled'}
            if set(numerics)-allowed:raise ValueError('Unknown material numerical option')
            c.update(numerics)
            c['feedbackFraction']=0;c['pilot']['fluxWm2']=0
            s=dict(pointCloud=True,area=self.area[ids,None],present=np.ones((len(ids),1),bool),
                combustible=np.full((len(ids),1),material!='inert'),x=self.p[ids,0,None],
                z=self.p[ids,2,None],height=self.p[ids,1,None])
            self.groups.append((ids,SolidModel(c,s)))
        self.ignitedObjects=set();self.firstIgnition=np.full(self.N,-1.)
        self.edge=surface['edges']
        self.hrr=np.zeros(self.N);self.feedback=np.zeros(self.N);self.crossFeedback=np.zeros(self.N)
        self.baseMass=sum(m.initialMass for _,m in self.groups)
        coo=self.heat.tocoo()
        cross=self.owner[coo.row]!=self.owner[coo.col]
        from scipy.sparse import coo_matrix
        self.crossHeat=coo_matrix((coo.data[cross],(coo.row[cross],coo.col[cross])),shape=self.heat.shape).tocsr()
        pilot=config['pilot']
        self.pilotMask=(self.owner==pilot['instance'])&(np.linalg.norm(self.p-np.asarray(pilot['position']),axis=1)<=pilot['radius'])
        if pilot.get('seatOnly',False):
            self.pilotMask=seat_pilot(surface,seat&(self.owner==pilot['instance']),np.asarray(pilot['position']),pilot['radius'])
        if not self.pilotMask.any():raise ValueError('Pilot does not touch supported selected object')
        self.pilotEnergy=0.;self.returnedEnergy=0.;self.cappedEnergy=0.;self.releasedEnergy=0.

    def fields(self):
        a=np.zeros((self.N,11),np.float64)
        for ids,m in self.groups:
            a[ids,0]=m.T[:,0,0];a[ids,1]=m.wood[:,0,:].sum(axis=1);a[ids,2]=m.char[:,0,:].sum(axis=1)
            a[ids,3]=m.water[:,0,:].sum(axis=1);a[ids,4]=m.flux[:,0];a[ids,5]=m.hrr[:,0]
            a[ids,6]=m.burning[:,0];a[ids,7]=self.feedback[ids];a[ids,8]=self.crossFeedback[ids]
            a[ids,9]=m.char[:,0,0]
            a[ids,10]=m.sootFlux[:,0]
        return a

    def step(self,dt):
        fields=self.fields();T=fields[:,0]
        self.hrr=fields[:,5]
        power=self.hrr*self.area
        raw=self.heat@power/self.area
        scale=np.minimum(1,self.c['maxIncidentFluxWm2']/np.maximum(raw,1e-20))
        self.feedback=raw*scale
        self.crossFeedback=(self.crossHeat@power/self.area)*scale
        self.returnedEnergy+=float(self.feedback@self.area)*dt
        self.cappedEnergy+=float(((raw-self.feedback)*self.area).sum())*dt
        self.releasedEnergy+=float(power.sum())*dt
        # Same-object mesh adjacency, never conduct across a furniture gap.
        lateral=np.zeros(self.N);i,j=self.edge.T
        distance=np.maximum(.01,np.linalg.norm(self.p[i]-self.p[j],axis=1))
        conductance=.15*.001*np.sqrt(np.minimum(self.area[i],self.area[j]))/distance
        # Enforce an explicit-step stability bound for very small mesh fragments.
        sums=np.bincount(np.r_[i,j],weights=np.r_[conductance,conductance],minlength=self.N)
        minCapacity=np.full(self.N,np.inf)
        for ids,m in self.groups:minCapacity[ids]=m.capacity()[:,0,0]*self.area[ids]
        stable=np.minimum(1,.2*minCapacity/(dt*np.maximum(sums,1e-20)))
        conductance*=np.minimum(stable[i],stable[j])
        flux=conductance*(T[j]-T[i])
        np.add.at(lateral,i,flux);np.add.at(lateral,j,-flux)
        pilot=self.pilotMask*self.c['pilot']['fluxWm2']*(self.time+dt*.5<self.c['pilot']['duration'])
        self.pilotEnergy+=float(pilot@self.area)*dt
        for ids,m in self.groups:
            m.step(dt,heat_feedback=self.feedback[ids,None],pilot_flux=pilot[ids,None],surface_conduction=(lateral/self.area)[ids,None])
            self.firstIgnition[ids]=m.firstIgnition[:,0]
        self.time+=dt
        for owner in np.unique(self.owner):
            ids=self.owner==owner
            if owner not in self.ignitedObjects and (self.firstIgnition[ids]>=0).any():
                self.ignitedObjects.add(owner)
                self.events.append(dict(time=self.time,object=int(owner),externalPilot=bool((self.pilotMask[ids]& (pilot[ids]>0)).any()),
                    peakIncomingFluxWm2=float(self.feedback[ids].max()),peakCrossObjectFluxWm2=float(self.crossFeedback[ids].max())))

    def summary(self):
        a=self.fields();summaries=[m.summary() for _,m in self.groups]
        objects=[]
        for owner in np.unique(self.owner):
            mask=self.owner==owner;area=self.area[mask]
            objects.append(dict(id=int(owner),hrrW=float((a[mask,5]*area).sum()),woodKg=float((a[mask,1]*area).sum()),
                charKg=float((a[mask,2]*area).sum()),burningAreaM2=float((a[mask,6]*area).sum()),maxTemperatureK=float(a[mask,0].max()),
                maxCrossHeatFluxWm2=float(self.crossFeedback[mask].max())))
        return dict(time=self.time,hrrW=float((a[:,5]*self.area).sum()),burningAreaM2=float((a[:,6]*self.area).sum()),
            ignitedAreaM2=float(self.area[self.firstIgnition>=0].sum()),
            ignitedOutsidePilotM2=float(self.area[(self.firstIgnition>=0)&~self.pilotMask].sum()),
            pilotAreaM2=float(self.area[self.pilotMask].sum()),pilotEnergyJ=self.pilotEnergy,
            releasedEnergyJ=self.releasedEnergy,returnedEnergyJ=self.returnedEnergy,cappedHeatEnergyJ=self.cappedEnergy,
            massErrorKg=sum(r['massErrorKg'] for r in summaries),maxEnergyBalanceErrorJ=sum(r['maxEnergyBalanceErrorJ'] for r in summaries),
            objects=objects,ignitedObjects=len(self.ignitedObjects))
