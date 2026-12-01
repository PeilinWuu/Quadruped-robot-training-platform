"""Matched chair-to-table experiment; no secondary external ignition."""
import copy
import json
import time
from pathlib import Path
import numpy as np
from scipy.sparse import load_npz, coo_matrix
from scipy.spatial import cKDTree
from chair_material_study import setup as chair_setup, BASE, TOOLS, write, sha
from scene_model import SceneModel
from solid_model import SolidModel

ROOT=BASE.parent/'chair-table-v1'

def setup(no_cross=False):
    chair,_,chairids=chair_setup()
    raw=dict(np.load(BASE/'surfaces.npz'));ids=np.flatnonzero(np.isin(raw['owner'],[113,116]))
    remap=np.full(len(raw['owner']),-1);remap[ids]=np.arange(len(ids))
    s={k:v[ids] for k,v in raw.items() if k!='edges'}
    e=remap[raw['edges']];s['edges']=e[(e>=0).all(1)]
    assert np.all(s['owner'][s['edges'][:,0]]==s['owner'][s['edges'][:,1]])
    c=copy.deepcopy(chair.c);c['instances']=[113,116]
    h=load_npz(BASE/'heat.npz')[ids][:,ids]
    m=SceneModel(c,s,h,[{'id':113},{'id':116}])
    if no_cross:m.heat-=m.crossHeat;m.crossHeat=m.crossHeat*0
    mats=copy.deepcopy(chair.materials)
    table=copy.deepcopy(mats['wood_frame'])
    table.update(name='Assumed wooden dining table, effective exposed 15 mm depth',
                 density=650.,moistureRatio=.08,layers=[.001]*15)
    mats['table_wood']=table
    part=np.full(len(ids),'table_wood',dtype='<U24');part[s['owner']==116]=chair.material
    m.material=part;m.materials=mats;m.groups=[]
    base=json.loads((TOOLS/'solid_config.json').read_text())
    for name,mat in mats.items():
        ix=np.flatnonzero(part==name)
        config=copy.deepcopy(base);config.update(material=mat,heatIntegration='implicit',thermalGeometry='mass-volume',feedbackFraction=0)
        config['pilot']['fluxWm2']=0
        surf=dict(pointCloud=True,area=s['area'][ix,None],present=np.ones((len(ix),1),bool),combustible=np.ones((len(ix),1),bool),
                  x=s['position'][ix,0,None],z=s['position'][ix,2,None],height=s['position'][ix,1,None])
        m.groups.append((ix,SolidModel(config,surf)))
    m.baseMass=sum(g.initialMass for _,g in m.groups)
    assert not m.pilotMask[s['owner']==113].any()
    return m,s,ids

def run(no_cross=False,half_dt=False):
    dest=ROOT/('half-dt' if half_dt else 'no-cross' if no_cross else 'spread');dest.mkdir(parents=True,exist_ok=True)
    m,s,ids=setup(no_cross);states=[];chars=[];rows=[];start=time.perf_counter()
    if half_dt:m.c.update(dt=.0125,duration=120.)
    stride=round(m.c['sampleSeconds']/m.c['dt']);steps=round(m.c['duration']/m.c['dt'])
    cross_j=np.zeros(m.N)
    for step in range(steps+1):
        if step%stride==0:
            states.append(m.fields().astype('f4'));rows.append(m.summary());char=np.zeros(m.N)
            for ix,g in m.groups:char[ix]=1-g.wood[:,0,0]/g.initial[:,0,0]
            chars.append(char)
        if step<steps:
            m.step(m.c['dt']);cross_j+=m.crossFeedback*s['area']*m.c['dt']
        if step%(stride*60)==0:print(dest.name,round(m.time,1),[(o['id'],round(o['hrrW']),round(o['maxTemperatureK'])) for o in rows[-1]['objects']],flush=True)
    states=np.asarray(states);mask=s['owner']==113
    if no_cross:assert not (m.firstIgnition[mask]>=0).any() and states[:,mask,8].max()==0
    assert np.isfinite(states).all() and max(abs(r['massErrorKg']) for r in rows)<1e-7
    assert rows[-1]['returnedEnergyJ']<=rows[-1]['releasedEnergyJ']*.71
    np.savez_compressed(dest/'material-states.npz',states=states,char=np.asarray(chars),**{k:s[k] for k in ['position','normal','area','owner']},
                        part=m.material,sourcePatchIds=ids,firstIgnition=m.firstIgnition,pilot=m.pilotMask,time=np.arange(len(states))*.5,crossReceivedJ=cross_j)
    write(dest/'materials.json',dict(materials=m.materials,config=m.c,scope='Assumed materials. Same chair as chair-material-v1. Reduced bounded visibility-aware heat exchange, not CFD. Fixed geometry.',noCross=no_cross))
    table_events=[e for e in m.events if e['object']==113]
    near,j=cKDTree(s['position'][mask]).query(s['position'][~mask]);ci=int(near.argmin())
    report=dict(rows=rows,events=m.events,noCross=no_cross,seconds=time.perf_counter()-start,
                minimumSupportedSurfaceDistanceM=float(near.min()),
                closestChairPosition=s['position'][~mask][ci].tolist(),closestTablePosition=s['position'][mask][j[ci]].tolist(),
                tableFirstIgnition=table_events[0]['time'] if table_events else None,
                tableIgnitedPatches=int((m.firstIgnition[mask]>=0).sum()),tableIgnitedAreaM2=float(s['area'][mask&(m.firstIgnition>=0)].sum()),
                tableMaxTemperatureK=float(states[:,mask,0].max()),tableMaxCrossFluxWm2=float(states[:,mask,8].max()),
                tableCrossReceivedJ=float(cross_j[mask].sum()),tablePeakHRRW=max(r['objects'][0]['hrrW'] for r in rows),
                maxReturnFraction=float(m.heat.sum(0).max()),inputHashes={f:sha(BASE/f) for f in ['surfaces.npz','heat.npz']},
                implementationHash=sha(Path(__file__)),stateHash=sha(dest/'material-states.npz'))
    write(dest/'solid-report.json',report)
    print('RESULT',dest.name,{k:report[k] for k in ['tableFirstIgnition','tableIgnitedPatches','tableMaxTemperatureK','tableMaxCrossFluxWm2','tablePeakHRRW']},flush=True)

if __name__=='__main__':
    import sys
    if '--half-dt' in sys.argv:run(half_dt=True)
    else:run();run(True)
