"""Single GS chair: assumed layered materials, finite fuel, official Pyro setup.

Solid model has SI bookkeeping but uncalibrated flame heat-return closure.
The gas adapter is visual, not a conservative SI combustion/oxygen solver.
"""
import argparse
import copy
import json
import hashlib
import time
from pathlib import Path
import numpy as np

TOOLS=Path(__file__).resolve().parent
ROOT=Path('D:/interiorgs_data/houdini-gs/chair-material-v1')
OUT=ROOT/'chair116-material'
BASE=ROOT.parent/'scene-fire'
OLD=ROOT.parent/'gs-char-refine-v5/chair116-char'

def write(p,d):
    p.write_text(json.dumps(d,indent=2,ensure_ascii=False),encoding='utf-8')

def sha(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()

def setup(no_pilot=False,no_return=False):
    from scipy.sparse import load_npz
    from scene_model import SceneModel
    from solid_model import SolidModel
    from material_hypotheses import layered_seats
    from flammability_hypotheses import apply
    raw=dict(np.load(BASE/'surfaces.npz'));ids=np.flatnonzero(raw['owner']==116)
    remap=np.full(len(raw['owner']),-1);remap[ids]=np.arange(len(ids))
    s={k:v[ids] for k,v in raw.items() if k!='edges'}
    e=remap[raw['edges']];s['edges']=e[(e>=0).all(1)]
    heat=load_npz(BASE/'heat.npz')[ids][:,ids]
    c=json.loads((TOOLS/'scene_fire_config.json').read_text())
    c.update(duration=240.,dt=.025,sampleSeconds=.5,surfaceFeedbackRadius=.16,
             contactReturnShare=.35,contactReturnRadius=.14)
    c['pilot'].update(radius=.14,duration=45.,fluxWm2=45000.,seatOnly=True)
    if no_pilot:c['pilot']['fluxWm2']=0.
    c['upholsteredSeatHypothesis'].update(instances=[116],material='textile_foam')
    m=SceneModel(c,s,heat,[{'id':116}])
    if no_return:m.heat=m.heat*0;m.crossHeat=m.crossHeat*0
    base=json.loads((TOOLS/'solid_config.json').read_text())
    wood=copy.deepcopy(base['material'])
    wood.update(name='Assumed hardwood frame',density=580.,cp=1600.,conductivity=.16,
        charConductivity=.075,moistureRatio=.06,layers=[.001]*12,sootYield=.018)
    back=copy.deepcopy(wood);back.update(name='Assumed laminated wood backrest',density=540.,
        layers=[.001]*8,activationEnergy=122000.,charYield=.18)
    seat=apply(layered_seats(wood)['textile_foam'],'balanced',1.)
    seat['name']='Assumed green textile over 50 mm flexible PU-like foam'
    # Scale only the hidden filling from the former 60 mm counterfactual.
    for i,l in enumerate(seat['layerMaterials']):
        if i:seat['layers'][i]*=50/60
    mats={'wood_frame':wood,'wood_back':back,'seat_cover_foam':seat}
    part=np.full(len(ids),'wood_frame',dtype='<U24')
    part[s['position'][:,1]>.54]='wood_back'
    seatmask=(s['position'][:,1]>.32)&(s['position'][:,1]<.52)&(s['normal'][:,1]>.45)
    part[seatmask]='seat_cover_foam'
    m.material=part;m.materials=mats;m.groups=[]
    for name,mat in mats.items():
        ix=np.flatnonzero(part==name);config=copy.deepcopy(base)
        config.update(material=mat,heatIntegration='implicit',thermalGeometry='mass-volume',feedbackFraction=0)
        config['pilot']['fluxWm2']=0
        surf=dict(pointCloud=True,area=s['area'][ix,None],present=np.ones((len(ix),1),bool),
            combustible=np.ones((len(ix),1),bool),x=s['position'][ix,0,None],
            z=s['position'][ix,2,None],height=s['position'][ix,1,None])
        m.groups.append((ix,SolidModel(config,surf)))
    m.baseMass=sum(g.initialMass for _,g in m.groups)
    return m,s,ids

def solid():
    from scipy.spatial import cKDTree
    OUT.mkdir(parents=True,exist_ok=True)
    m,s,ids=setup();states=[];charstates=[];rows=[];start=time.perf_counter()
    stride=round(m.c['sampleSeconds']/m.c['dt']);steps=round(m.c['duration']/m.c['dt'])
    for step in range(steps+1):
        if step%stride==0:
            states.append(m.fields().astype('f4'));rows.append(m.summary())
            char=np.zeros(m.N)
            for ix,g in m.groups:
                # Visible char follows surface conversion, not whole-column depletion.
                char[ix]=1-g.wood[:,0,0]/g.initial[:,0,0]
            charstates.append(char)
        if step<steps:m.step(m.c['dt'])
        if step%(stride*40)==0:print('SOLID',round(m.time,2),round(rows[-1]['hrrW']),flush=True)
    a=np.asarray(states);times=np.arange(len(a))*m.c['sampleSeconds']
    np.savez_compressed(OUT/'material-states.npz',states=a,position=s['position'],normal=s['normal'],area=s['area'],
        part=m.material,sourcePatchIds=ids,firstIgnition=m.firstIgnition,pilot=m.pilotMask,time=times,char=np.asarray(charstates))
    spec=dict(schema='assumed-chair-materials-v1',instance=116,materials=m.materials,config=m.c,
        visualEvidence='Green padded seat and brown curved back/frame. Hidden foam and wood species are invented scenario assumptions.',
        fasteners='Assumed steel, noncombustible; no resolved fastener geometry, so no separate emitter or invented GS part.',
        parts={n:dict(patches=int((m.material==n).sum()),areaM2=float(s['area'][m.material==n].sum())) for n in m.materials},
        limits='Effective exposed thermal columns, not full watertight object mass. Reduced bounded heat return; no CFD-to-solid or oxygen coupling. Geometry stays fixed.')
    write(OUT/'materials.json',spec)
    write(OUT/'solid-report.json',dict(rows=rows,seconds=time.perf_counter()-start,
        peakKW=max(r['hrrW'] for r in rows)/1000,codeHash=sha(Path(__file__)),surfaceHash=sha(BASE/'surfaces.npz')))
    assert np.isfinite(a).all() and np.diff(a[:,:,1],axis=0).max()<1e-5
    assert max(abs(r['massErrorKg']) for r in rows)<1e-7
    old=np.load(OLD/'solid.npz');_,nearest=cKDTree(s['position']).query(old['position'])
    occ=a[:,nearest,1]/a[0,nearest,1];burning=a[:,nearest,6]>0
    np.savez_compressed(OUT/'solid.npz',position=old['position'],normal=old['normal'],occupancy=occ,
        temperature=a[:,nearest,0],burning=burning,seed=m.pilotMask[nearest],lower=old['lower'],time=times,
        firstIgnition=m.firstIgnition[nearest],materialPatch=nearest)
    import shutil
    shutil.copy2(OLD/'damage-map.bin',OUT/'damage-map.bin')
    q=(1-np.asarray(charstates)[:,nearest]).astype('<f4');(OUT/'damage-fuel.bin').write_bytes(q.tobytes())
    d=json.loads((OLD/'damage.json').read_text());d.update(frames=len(a),fuelHash=sha(OUT/'damage-fuel.bin'),solidHash=sha(OUT/'solid.npz'),
        rules='RGB char from surface-layer conversion; no alpha/position/scale modification.',appearance='char-only',
        rows=[dict(frame=i,damage=float(1-occ[i].mean()),surfaceChar=float(1-q[i].mean())) for i in range(len(q))])
    write(OUT/'damage.json',d)
    debug=np.stack([burning.astype('u1'),np.rint(occ*255).astype('u1')],axis=-1)
    names=['seat_cover_foam','wood_back','wood_frame']
    (OUT/'solid-debug.bin').write_bytes(debug.tobytes());write(OUT/'solid-debug.json',dict(position=old['position'].tolist(),frames=len(a),sha256=sha(OUT/'solid-debug.bin'),motion=None,
        materials=[names.index(str(v)) for v in m.material[nearest]],materialNames=['织物与泡沫座垫','木质靠背','木质框架']))
    print('SOLID COMPLETE',max(r['hrrW'] for r in rows)/1000,flush=True)

def sources():
    import hou
    a=np.load(OUT/'material-states.npz');s=np.load(OUT/'solid.npz');pos=s['position'];normal=s['normal'];patch=s['materialPatch']
    dx=.0125;lo=np.floor((pos.min(0)-.07)/dx)*dx;dims=np.ceil((pos.max(0)+.07-lo)/dx).astype(int);hi=lo+dims*dx
    counts=np.bincount(patch,minlength=len(a['area']));area=a['area'][patch]/counts[patch]
    # Fine GS-supported surface sampling with conserved assigned patch area.
    rows=[];cols=[];weights=[]
    for offset in [-.018,.018]:
        q=(pos+normal*offset-lo)/dx-.5;b=np.floor(q).astype(int);frac=q-b
        for x in [0,1]:
          for y in [0,1]:
            for z in [0,1]:
                d=np.array([x,y,z]);ix=b+d
                assert ((ix>=0)&(ix<dims)).all()
                rows.extend((ix[:,2]*dims[1]+ix[:,1])*dims[0]+ix[:,0]);cols.extend(np.arange(len(pos)))
                weights.extend(np.prod(np.where(d,frac,1-frac),axis=1)*.5*area/dx**2)
    rows=np.asarray(rows);cols=np.asarray(cols);weights=np.asarray(weights)
    speed=12.;fps=24;frames=round(float(a['time'][-1])/speed*fps)+1;records=[];folder=OUT/'sources';folder.mkdir(exist_ok=True)
    for f in range(frames):
        t=f/fps*speed;i=min(int(t/.5+1e-8),len(a['states'])-1);fields=a['states'][i,patch]
        hrr=fields[:,5];active=(a['firstIgnition'][patch]>=0)&(t>=a['firstIgnition'][patch])
        hrr=hrr*active
        raster=lambda v:np.bincount(rows,weights=weights*v[cols],minlength=int(np.prod(dims))).astype('f4')
        energy=raster(hrr/200000.)
        # Fixed material-to-artistic-unit transfer, identical in all frames.
        fuel=np.minimum(energy,.85);mask=np.where(energy>.002,.8,0).astype('f4')
        soot=raster(fields[:,10]/.004*active)
        temp=np.minimum(energy*1.2,.8)
        g=hou.Geometry();g.addAttrib(hou.attribType.Prim,'name','')
        for name,grid in [('fuel',fuel),('fuel_mask',mask),('temperature',temp),('density',soot)]:
            v=g.createVolume(*map(int,dims),hou.BoundingBox(*(lo.tolist()+hi.tolist())));v.setAttribValue('name',name);v.setAllVoxels(grid.tolist())
        g.saveToFile(str(folder/f'source.{f+1:04d}.bgeo.sc'))
        burning=s['burning'][i];release=hrr*area
        records.append(dict(frame=f+1,modelTime=t,solidIndex=i,burning=int(burning.sum()),outsideSeed=int(burning[~s['seed']].sum()),
            lower=int(burning[s['lower']].sum()),sourceSum=float(fuel.sum()),hrrW=float(release.sum()),
            centroid=(np.average(pos,axis=0,weights=release) if release.sum()>0 else pos.mean(0)).tolist(),damage=0))
    gaslo=(pos.min(0)-[.42,.08,.42]).tolist();gaslo[1]=max(-.02,gaslo[1]);gashi=(pos.max(0)+[.42,1.4,.42]).tolist()
    write(OUT/'source_manifest.json',dict(schema='gs-native-to-pyro-v1',instance=116,source=str(folder),frames=frames,fps=fps,speed=speed,
        sourceNodes=len(pos),lower=pos.min(0).tolist(),upper=pos.max(0).tolist(),gasLower=gaslo,gasUpper=gashi,rows=records,
        materialStudy=True,solidStateSha256=sha(OUT/'solid.npz'),dynamic=False,collisionShellM=.005,
        note='SI assumed-material timeline sampled 12x faster than gas clock. HRR/soot drive visual source; no claim of SI gas mass/energy conservation.',
        sourceCalibration=dict(hrrWm2PerFuelUnit=200000,sootKgM2SPerDensityUnit=.004,fuelCap=.85),
        materialSpecHash=sha(OUT/'materials.json')))
    print('SOURCES COMPLETE',frames,dims.tolist(),flush=True)

def controls():
    for name,kwargs,duration,dt in [('no-ignition',dict(no_pilot=True),60.,.05),('no-return',dict(no_return=True),240.,.025)]:
        m,s,_=setup(**kwargs);peak=0.;energy=0.
        for _ in range(round(duration/dt)):
            m.step(dt);q=float(m.fields()[:,5]@s['area']);peak=max(peak,q);energy+=q*dt
        if name=='no-ignition':assert peak==0 and not m.ignitedObjects
        else:assert not ((m.firstIgnition>=0)&~m.pilotMask).any()
        write(OUT/(name+'-control.json'),dict(passed=True,dt=dt,seconds=duration,peakKW=peak/1000,
            releasedMJ=energy/1e6,ignitedPatches=int((m.firstIgnition>=0).sum()),summary=m.summary()))

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('stage',choices=['solid','sources','controls']);args=p.parse_args();globals()[args.stage]()
