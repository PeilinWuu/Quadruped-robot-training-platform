"""Offline chair experiment: layered two-face heating -> Hex8 equilibrium -> GS.

Materials and attachment locations are explicit scene assumptions, not measured
wood properties. Heat input is replayed from the old solid heat-return closure.
"""
import argparse
import json
import shutil
import time
from pathlib import Path
import numpy as np
from chair_material_study import OUT as CHAIR, write, sha

OUT=Path('D:/interiorgs_data/houdini-gs/chair116-thermofem-v1')
OLD=OUT.parent/'chair116-deform-v1'
FRAMES=193


def polynomial(u,v):
    return np.stack([np.ones_like(u),u,v,u*u,u*v],axis=-1)


def geometry():
    from thermo_fem import SIGNS
    from chair_deformation import decode_sog
    a=np.load(CHAIR/'material-states.npz');p=a['position'];back=a['part']=='wood_back'
    origin=np.average(p[back],axis=0,weights=a['area'][back]);origin[1]=.52
    normal=origin-p[a['part']=='seat_cover_foam'].mean(0);normal[1]=0;normal/=np.linalg.norm(normal)
    side=np.cross([0.,1.,0.],normal);basis=np.column_stack([side,[0.,1.,0.],normal])
    _,gs,_,_=decode_sog()
    supported=np.fromfile(OLD/'motion-map.bin','<f4')[:len(gs)]>0
    local=(gs[supported]-origin)@basis
    coeff=np.linalg.lstsq(polynomial(local[:,0],local[:,1]),local[:,2],rcond=None)[0]
    residual=local[:,2]-polynomial(local[:,0],local[:,1])@coeff
    bounds=np.array([[local[:,0].min()-.01,0.,-.004],[local[:,0].max()+.01,local[:,1].max()+.005,.004]])
    dims=np.array([16,10,4]);axes=[np.linspace(bounds[0,j],bounds[1,j],dims[j]+1) for j in range(3)]
    uvw=np.array(np.meshgrid(*axes,indexing='ij')).reshape(3,-1).T
    du=coeff[1]+2*coeff[3]*uvw[:,0]+coeff[4]*uvw[:,1];dv=coeff[2]+coeff[4]*uvw[:,0]
    normals=np.column_stack([-du,-dv,np.ones(len(uvw))]);normals/=np.linalg.norm(normals,axis=1)[:,None]
    xyz=np.column_stack([uvw[:,:2],polynomial(uvw[:,0],uvw[:,1])@coeff])+uvw[:,2,None]*normals
    rest=origin+xyz@basis.T;grid=np.arange(len(rest)).reshape(*(dims+1))
    cells=np.array(list(np.ndindex(*dims)));bits=((SIGNS+1)/2).astype(int)
    elements=grid[tuple((cells[:,None,:]+bits[None,:,:]).transpose(2,0,1))]
    fixed=(uvw[:,1]==0)&((uvw[:,0]<axes[0][2]+1e-9)|(uvw[:,0]>axes[0][-3]-1e-9))
    np.savez_compressed(OUT/'proxy.npz',rest=rest,elements=elements,fixed=fixed,uvw=uvw,cells=cells)
    spec=dict(schema='chair-thermo-fem-v1',origin=origin.tolist(),basis=basis.tolist(),coeff=coeff.tolist(),
        bounds=bounds.tolist(),dims=dims.tolist(),thicknessM=.008,attachment='Two bottom corner strips, each two elements wide; all translational DOFs fixed.',
        fitRmsM=float(np.sqrt(np.mean(residual**2))),fitMaxM=float(abs(residual).max()),fitSource='565 semantically supported decoded SOG centers; offsets retained by local affine binding.',
        constitutive='Total-Lagrangian St Venant-Kirchhoff; isotropic effective elasticity, anisotropic Green eigenstrain; full Hex8 quadrature.',
        parameters=dict(youngPa=2e9,poisson=.28,charStiffnessFraction=.015,dryShrink=[.01,.002,.02],pyroShrink=[.02,.005,.05],thermalExpansion=[5e-6,3e-6,12e-6]),
        limitations=['Assumed 8 mm laminated plate and supports, not recovered hidden geometry.',
            'Independent normal heat columns; no in-plane heat conduction.',
            'Replayed reduced heat input; no Pyro-to-solid feedback, oxygen, fracture, contact or delamination.',
            '96 material seconds retimed to 8 gas seconds; quasi-static mechanics, not real-time material motion.',
            'Effective isotropic stiffness, small elastic strain with finite rotation; no mesh-convergence claim.'])
    write(OUT/'mechanics.json',spec)
    return spec


def thermal():
    from scipy.spatial import cKDTree
    from solid_model import SolidModel
    OUT.mkdir(parents=True,exist_ok=True);spec=geometry();a=np.load(CHAIR/'material-states.npz')
    basis=np.array(spec['basis']);origin=np.array(spec['origin']);bounds=np.array(spec['bounds']);dims=np.array(spec['dims'])
    axes=[np.linspace(bounds[0,j],bounds[1,j],dims[j]+1) for j in range(2)]
    uv=np.array(np.meshgrid(*[(x[:-1]+x[1:])/2 for x in axes],indexing='ij')).reshape(2,-1).T
    coeff=np.array(spec['coeff']);du=coeff[1]+2*coeff[3]*uv[:,0]+coeff[4]*uv[:,1];dv=coeff[2]+coeff[4]*uv[:,0]
    area=np.diff(axes[0])[0]*np.diff(axes[1])[0]*np.sqrt(1+du*du+dv*dv)
    ix=np.flatnonzero(a['part']=='wood_back');local=(a['position'][ix]-origin)@basis
    normal_dot=a['normal'][ix]@basis[:,2];flux=[]
    for sign in [1,-1]:
        candidates=np.flatnonzero(normal_dot*sign>.15)
        distance,near=cKDTree(local[candidates,:2]).query(uv,k=4)
        weights=1/np.maximum(distance,.008)**2;weights/=weights.sum(1)[:,None]
        values=a['states'][:FRAMES,ix[candidates[near]],7]
        # Do not extrapolate a hot source to unsupported proxy corners.
        flux.append((values*weights).sum(2)*(distance[:,0]<.055))
    front,back=flux
    material=json.loads((CHAIR/'materials.json').read_text())['materials']['wood_back']
    config=json.loads(Path(__file__).with_name('solid_config.json').read_text())
    config.update(material=material,heatIntegration='implicit',thermalGeometry='fixed',feedbackFraction=0.,backEmissivity=.9,diagnosticsEnabled=True,twoSidedIgnition=True)
    n=len(uv);surface=dict(pointCloud=True,present=np.ones((n,1),bool),combustible=np.ones((n,1),bool),area=area[:,None],x=uv[:,0,None],z=uv[:,1,None],height=np.zeros((n,1)))
    model=SolidModel(config,surface);history={k:[] for k in ['T','wood','char','water','flux','hrr','sootFlux','burning']};rows=[]
    start=time.perf_counter();dt=.025
    for step in range(3841):
        if step%20==0:
            for k in history:history[k].append(getattr(model,k)[:,0].copy())
            rows.append(model.summary())
        if step==3840:break
        t=(step+.5)*dt/.5;i=int(t);f=t-i
        qf=front[i]*(1-f)+front[i+1]*f;qb=back[i]*(1-f)+back[i+1]*f
        model.step(dt,external_flux=qf[:,None],back_flux=qb[:,None],heat_feedback=np.maximum(qf,qb)[:,None],pilot_flux=0.)
        if step%800==0:print('THERMAL',step*dt,rows[-1]['maxTemperatureK'],flush=True)
    history={k:np.array(v) for k,v in history.items()}
    np.savez_compressed(OUT/'layer-states.npz',**history,uv=uv,area=area,initial=model.initial[:,0],frontFlux=front,backFlux=back,time=a['time'][:FRAMES])
    report=dict(rows=rows,wallSeconds=time.perf_counter()-start,sourceHash=sha(CHAIR/'material-states.npz'),
        maxFrontBackDifferenceK=float(abs(history['T'][:,:,0]-history['T'][:,:,-1]).max()),
        maxMassErrorKg=max(abs(r['massErrorKg']) for r in rows),maxEnergyBalanceErrorJ=model.maxEnergyError,
        peakInputFluxWm2=float(max(front.max(),back.max())),uniqueColumnCount=n)
    assert report['maxMassErrorKg']<1e-8 and model.maxEnergyError<.01
    write(OUT/'thermal-report.json',report);print(json.dumps({k:v for k,v in report.items() if k!='rows'},indent=2),flush=True)


def mechanics():
    from thermo_fem import HexSolid,mechanical_checks
    spec=json.loads((OUT/'mechanics.json').read_text());p=np.load(OUT/'proxy.npz');a=np.load(OUT/'layer-states.npz')
    fem=HexSolid(p['rest'],p['elements'],p['fixed']);params=spec['parameters'];dims=spec['dims'];cells=p['cells']
    column=cells[:,0]*dims[1]+cells[:,1]
    # Gauss points interpolate thermal layer centers, including either exposed face.
    qlocal=np.einsum('qa,eaj->eqj',fem.n,p['uvw'][p['elements']]);z=qlocal[:,:,2]
    layer=np.clip((.004-z)/.001-.5,0,7);l0=layer.astype(int);l1=np.minimum(l0+1,7);mix=layer-l0
    def sample(field,frame):
        arr=a[field][frame];return arr[column[:,None],l0]*(1-mix)+arr[column[:,None],l1]*mix
    c=np.array(spec['coeff']);u=qlocal[:,:,0];v=qlocal[:,:,1]
    du=c[1]+2*c[3]*u+c[4]*v;dv=c[2]+c[4]*u
    tangent=np.stack([np.ones_like(u),np.zeros_like(u),du],axis=-1);tangent/=np.linalg.norm(tangent,axis=-1)[...,None]
    normal=np.stack([-du,-dv,np.ones_like(u)],axis=-1);normal/=np.linalg.norm(normal,axis=-1)[...,None]
    grain=np.cross(normal,tangent);local_basis=np.stack([tangent,grain,normal],axis=-1)
    rotation=np.array(spec['basis'])@local_basis
    nodes=[];reports=[];x=p['rest'].copy();start=time.perf_counter()
    for frame in range(0,FRAMES,4):
        temp=sample('T',frame);wood=sample('wood',frame);char=sample('char',frame);water=sample('water',frame)
        virgin=wood/(540*.001);dry=1-water/(540*.001*.06);conversion=1-virgin
        hot=np.clip((temp-293.15)/550.,0,1)
        young=params['youngPa']*(params['charStiffnessFraction']+(1-params['charStiffnessFraction'])*virgin**2)*(1-.65*hot)
        free=-dry[...,None]*params['dryShrink']-conversion[...,None]*params['pyroShrink']+(temp-293.15)[...,None]*params['thermalExpansion']
        diagonal=.5*((1+free)**2-1);eigen=(rotation*diagonal[...,None,:])@np.swapaxes(rotation,2,3)
        rho=(wood+char+water)/.001
        x,report=fem.solve(x,young,params['poisson'],eigen,rho)
        report.update(frame=frame,materialTime=float(a['time'][frame]),maxDisplacementM=float(np.linalg.norm(x-p['rest'],axis=1).max()),minYoungPa=float(young.min()))
        reports.append(report);nodes.append(x.copy())
        print('FEM',frame,json.dumps(report),flush=True)
    knots=np.arange(0,FRAMES,4);poses=np.stack([np.interp(np.arange(FRAMES),knots,np.array(nodes)[:,n,j]) for n in range(len(x)) for j in range(3)],axis=-1).reshape(FRAMES,-1,3)
    np.savez_compressed(OUT/'fem-kinematics.npz',position=poses,rest=p['rest'],elements=p['elements'])
    spec.update(rows=reports,wallSeconds=time.perf_counter()-start,checks=mechanical_checks(),nodes=len(x),elements=len(p['elements']),fixedNodes=int(p['fixed'].sum()),
        maxDisplacementM=max(r['maxDisplacementM'] for r in reports),maxEquilibriumResidualN=max(r['residualMaxN'] for r in reports))
    write(OUT/'mechanics.json',spec)


def prepare():
    from scipy.spatial import cKDTree
    from scipy.spatial.transform import Rotation
    from itertools import permutations
    from chair_deformation import decode_sog
    from fem_binding import BakedFEM
    spec=json.loads((OUT/'mechanics.json').read_text());layers=np.load(OUT/'layer-states.npz')
    a=dict(np.load(CHAIR/'material-states.npz'));s=dict(np.load(CHAIR/'solid.npz'))
    a['states']=a['states'][:FRAMES].copy();a['char']=a['char'][:FRAMES].copy();a['time']=a['time'][:FRAMES]
    ix=np.flatnonzero(a['part']=='wood_back');basis=np.array(spec['basis']);local=(a['position'][ix]-spec['origin'])@basis
    _,nearest=cKDTree(layers['uv']).query(local[:,:2]);face=np.where(a['normal'][ix]@basis[:,2]>=0,0,7)
    # Each unique physical thermal column releases mass/heat once. Distribute to
    # four GS-supported surface patches, splitting rather than duplicating faces.
    distance,near=cKDTree(local[:,:2]).query(layers['uv'],k=4)
    weights=1/np.maximum(distance,.008)**2;weights/=weights.sum(1)[:,None]
    transfer=np.zeros((len(ix),len(layers['uv'])))
    for k in range(4):transfer[near[:,k],np.arange(len(layers['uv']))]+=weights[:,k]*layers['area']/a['area'][ix[near[:,k]]]
    f=a['states'][:,ix].copy();f[:,:,0]=layers['T'][:,nearest,face]
    for channel,name in [(1,'wood'),(2,'char'),(3,'water')]:f[:,:,channel]=layers[name].sum(2)@transfer.T
    for channel,name in [(4,'flux'),(5,'hrr'),(10,'sootFlux')]:f[:,:,channel]=layers[name]@transfer.T
    f[:,:,6]=f[:,:,5]>1.;f[:,:,9]=layers['char'][:,nearest,face]
    a['states'][:,ix]=f;a['char'][:,ix]=1-layers['wood'][:,nearest,face]/layers['initial'][nearest,face]
    first=np.argmax(f[:,:,6]>0,axis=0);a['firstIgnition'][ix]=np.where(f[:,:,6].any(0),a['time'][first],-1)
    np.savez_compressed(OUT/'material-states.npz',**a)
    patch=s['materialPatch'];occupancy=a['states'][:,patch,1]/np.maximum(a['states'][0,patch,1],1e-12)
    s.update(occupancy=occupancy,temperature=a['states'][:,patch,0],burning=a['states'][:,patch,6]>0,time=a['time'],firstIgnition=a['firstIgnition'][patch])
    np.savez_compressed(OUT/'solid.npz',**s)
    for name in ['damage-map.bin','motion-map.bin','collision-rest.npz']:shutil.copy2(OLD/name,OUT/name)
    shutil.copy2(CHAIR/'source_manifest.json',OUT/'source_manifest.json')
    fuel=(1-a['char'][:,patch]).astype('<f4');(OUT/'damage-fuel.bin').write_bytes(fuel.tobytes())
    debugbytes=np.stack([s['burning'].astype('u1'),np.rint(np.clip(occupancy,0,1)*255).astype('u1')],axis=-1)
    (OUT/'solid-debug.bin').write_bytes(debugbytes.tobytes())
    (OUT/'solid-temperature.bin').write_bytes(np.rint(s['temperature']).astype('<u2').tobytes())
    deform=BakedFEM(OUT);_,gs,rotations,scales=decode_sog()
    mapping=np.fromfile(OUT/'motion-map.bin','<f4')[:len(gs)];moving=np.flatnonzero(mapping>0);n=len(moving)
    assert np.array_equal(mapping[moving],np.arange(n)+1)
    poses=np.zeros((FRAMES,n,3,4),'<f4');previous=rotations[moving].copy();perms=np.array(list(permutations(range(3))))
    max_displacement=0.;min_det=1.;max_cov=0.;surface=[]
    c=np.load(OUT/'collision-rest.npz');cp=c['position'][c['selected']]
    for frame in range(FRAMES):
        moved,f=deform(gs[moving],frame);surf,sf=deform(s['position'],frame);surface.append(surf)
        _,cf=deform(cp,frame);min_det=min(min_det,float(np.linalg.det(f).min()),float(np.linalg.det(sf).min()),float(np.linalg.det(cf).min()))
        max_displacement=max(max_displacement,float(np.linalg.norm(moved-gs[moving],axis=1).max()))
        factor=(f@rotations[moving])*scales[moving,None,:];cov=factor@np.swapaxes(factor,1,2)
        values,basis_out=np.linalg.eigh(cov);dots=np.swapaxes(previous,1,2)@basis_out
        scores=np.stack([np.abs(dots[:,np.arange(3),perm]).sum(1) for perm in perms],axis=1);order=perms[scores.argmax(1)]
        values=np.take_along_axis(values,order,axis=1);basis_out=np.take_along_axis(basis_out,order[:,None,:],axis=2)
        signs=np.where(np.sum(basis_out*previous,axis=1)<0,-1.,1.);basis_out*=signs[:,None,:]
        basis_out[np.linalg.det(basis_out)<0,:,2]*=-1
        quat=Rotation.from_matrix(basis_out).as_quat()
        if frame:quat[(quat*poses[frame-1,:,1]).sum(1)<0]*=-1
        poses[frame,:,0,:3]=moved;poses[frame,:,1]=quat;poses[frame,:,2,:3]=np.sqrt(np.maximum(values,1e-20));previous=basis_out
        rebuilt=(basis_out*values[:,None,:])@np.swapaxes(basis_out,1,2)
        max_cov=max(max_cov,float((np.linalg.norm(rebuilt-cov,axis=(1,2))/np.maximum(np.linalg.norm(cov,axis=(1,2)),1e-20)).max()))
    (OUT/'motion-poses.bin').write_bytes(poses.tobytes());(OUT/'surface-motion.bin').write_bytes(np.array(surface,'<f4').tobytes())
    motion=dict(schema='gs-baked-deformation-v1',frames=FRAMES,count=n,width=128,mapFile='motion-map.bin',mapHash=sha(OUT/'motion-map.bin'),
        posesFile='motion-poses.bin',posesHash=sha(OUT/'motion-poses.bin'),surfaceFile='surface-motion.bin',surfaceHash=sha(OUT/'surface-motion.bin'),
        layout='float32 [frame,movingGaussian,position/xyzwRotation/scale,RGBA]',maxDisplacementM=max_displacement,
        mechanics=dict(method='thermal-fem',nodes=spec['nodes'],elements=spec['elements'],file='mechanics.json'))
    damage=json.loads((CHAIR/'damage.json').read_text());damage.update(frames=FRAMES,motion=motion,fuelHash=sha(OUT/'damage-fuel.bin'),solidHash=sha(OUT/'solid.npz'),geometryStatic=False,
        rows=[dict(frame=i,damage=float(1-occupancy[i].mean()),surfaceChar=float(1-fuel[i].mean())) for i in range(FRAMES)],
        rules='Two-sided thermal columns drive char; Hex8 equilibrium drives local affine GS centers and covariance. No opacity deletion.')
    write(OUT/'damage.json',damage)
    debug=json.loads((CHAIR/'solid-debug.json').read_text());debug.update(frames=FRAMES,sha256=sha(OUT/'solid-debug.bin'),bakedMotion=motion,motion=None,owner=[116]*len(patch),temperatureFile='solid-temperature.bin',temperatureHash=sha(OUT/'solid-temperature.bin'))
    write(OUT/'solid-debug.json',debug)
    oldspec=json.loads((OLD/'beam.json').read_text());spec.update(gasLower=oldspec['gasLower'],gasUpper=oldspec['gasUpper'])
    write(OUT/'mechanics.json',spec)
    budget=float(abs(a['states'][:,ix,5]@a['area'][ix]-layers['hrr']@layers['area']).max())
    fixed=s['position'][:,1]<=spec['origin'][1]
    assert np.array_equal(np.array(surface)[:,fixed],np.broadcast_to(s['position'][fixed],(FRAMES,fixed.sum(),3)))
    assert min_det>.5 and max_cov<1e-8 and budget<.01
    checks=dict(passed=True,method='thermal-fem',frames=FRAMES,gasSeconds=8,materialSeconds=96,movingGaussians=n,
        unrelatedGaussiansMoved=0,maxDisplacementM=max_displacement,minJacobianDet=min_det,maxCovarianceRelativeError=max_cov,
        surfaceReleaseBudgetErrorW=budget,rootFixed=True,gasToSolidFeedback=False,
        maxEquilibriumResidualN=spec['maxEquilibriumResidualN'],maxProxyDisplacementM=spec['maxDisplacementM'],
        nodes=spec['nodes'],elements=spec['elements'],mechanicsChecks=spec['checks'],visualAcceptance='Pending user inspection')
    write(OUT/'verification.json',checks);print(json.dumps(checks,indent=2),flush=True)


def sources():
    import chair_deformation as pipeline
    pipeline.OUT=OUT;pipeline.CHAIR=OUT;pipeline.sources()


def package():
    import chair_deformation as pipeline
    pipeline.OUT=OUT;pipeline.package()


def verify():
    meta=json.loads((OUT/'volume/metadata.json').read_text());damage=json.loads((OUT/'damage.json').read_text());m=damage['motion']
    assert len(meta['frames'])==97 and meta['fps']==12
    for i,frame in enumerate(meta['frames']):
        path=OUT/'volume'/frame['file'];assert path.stat().st_size==int(np.prod(meta['dimensions']))*4 and sha(path)==frame['sha256']
        assert max(frame['clippedFraction'])==0 and meta['gsNative']['rows'][i]['solidIndex']==frame['sourceFrame']-1==i*2
    for file,hashkey in [(m['mapFile'],'mapHash'),(m['posesFile'],'posesHash'),(m['surfaceFile'],'surfaceHash')]:assert sha(OUT/file)==m[hashkey]
    debug=json.loads((OUT/'solid-debug.json').read_text());count=len(debug['position'])
    assert (OUT/'solid-debug.bin').stat().st_size==FRAMES*count*2 and sha(OUT/'solid-debug.bin')==debug['sha256']
    assert (OUT/debug['temperatureFile']).stat().st_size==FRAMES*count*2 and sha(OUT/debug['temperatureFile'])==debug['temperatureHash']
    assert (OUT/'damage-fuel.bin').stat().st_size==FRAMES*count*4 and sha(OUT/'damage-fuel.bin')==damage['fuelHash']
    poses=np.fromfile(OUT/'motion-poses.bin','<f4').reshape(FRAMES,m['count'],3,4)
    assert np.isfinite(poses).all() and (poses[:,:,2,:3]>0).all()
    assert np.max(abs(np.linalg.norm(poses[:,:,1],axis=2)-1))<1e-6 and np.min((poses[:-1,:,1]*poses[1:,:,1]).sum(2))>.5
    report=json.loads((OUT/'pyro/report.json').read_text());assert not report['warnings'] and report['fieldRanges']['flame'][1]>.1
    assert report['parameters']['col_animategeo']==report['parameters']['col_usevolumevelocity']==1
    checks=json.loads((OUT/'verification.json').read_text());spec=json.loads((OUT/'mechanics.json').read_text())
    checks.update(browserFrames=97,browserFps=12,allFrameHashesVerified=True,poseQuaternionsContinuous=True,maxExportClipping=0,
        pyroWallSeconds=report['wall_seconds'],pyroWarnings=report['warnings'],totalMiB=sum(p.stat().st_size for p in OUT.rglob('*') if p.is_file())/2**20,
        implementationHashes={name:sha(Path(__file__).with_name(name)) for name in ['chair_thermofem.py','thermo_fem.py','fem_binding.py','chair_deformation.py','solid_heat.py','solid_model.py']},
        limitations=spec['limitations']+['Static approximate relighting; no moving robot collider, SH rotation or app thermal export.'])
    write(OUT/'verification.json',checks);print(json.dumps(checks,indent=2),flush=True)


if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('stage',choices=['thermal','mechanics','prepare','sources','package','verify']);args=parser.parse_args();globals()[args.stage]()
