"""Controlled material and two-object proxy distance experiments, not calibrated CFD."""
import argparse, copy, json, time
from pathlib import Path
import numpy as np
from scipy.sparse import coo_matrix, load_npz, save_npz
from scipy.spatial import cKDTree
from chair_table_spread import setup
from chair_material_study import BASE, TOOLS, write, sha
from solid_model import SolidModel

ROOT=BASE.parent/'chair-table-sensitivity-v1'
CASES={
 'baseline':{},
 'dry':{'moistureRatio':.02},
 'moist':{'moistureRatio':.16},
 'light':{'density':450.},
 'dense':{'density':850.},
 'cut-45':{'cutSeconds':45.},
 'no-cross':{'cutSeconds':0.},
 'gap-0':{'retractM':0.},
 'gap-15':{'retractM':.15},
 'gap-30':{'retractM':.30},
 'gap-50':{'retractM':.50},
 'room-rays':{'retractM':0.,'fullRoomOcclusion':True},
}

def proxy_heat(m,s,ids,retract,dest,full_room=False):
    """Move supported chair triangles and receivers together. No stale room collision."""
    import trimesh
    from scene_heat import build
    chair=s['owner']==116;table=~chair
    direction=np.average(s['position'][chair],axis=0,weights=s['area'][chair])-np.average(s['position'][table],axis=0,weights=s['area'][table])
    direction[1]=0;direction/=np.linalg.norm(direction);delta=direction*retract
    s['position'][chair]+=delta
    m.p=s['position'];m.c['pilot']['position']=(np.asarray(m.c['pilot']['position'])+delta).tolist()
    overlay=np.load(BASE/'overlay.npz');raw=np.load(BASE/'surfaces.npz')
    owner=raw['owner'][overlay['patch']];keep=np.isin(owner,[113,116])
    triangles=overlay['triangles'][keep].copy();triangles[owner[keep]==116]+=delta
    mesh=trimesh.Trimesh(vertices=triangles.reshape(-1,3),faces=np.arange(triangles.size//3).reshape(-1,3),process=False)
    if full_room:
        assert retract==0
        import shutil
        shutil.copy2(BASE/'occluders.ply',dest/'occluders.ply')
    else:mesh.export(dest/'occluders.ply')
    np.savez_compressed(dest/'surfaces.npz',**s)
    c=copy.deepcopy(m.c);c['maxNeighbors']=len(m.p)
    build(c,dest)
    candidate=load_npz(dest/'heat.npz').tocoo();cross=s['owner'][candidate.row]!=s['owner'][candidate.col]
    cross=coo_matrix((candidate.data[cross],(candidate.row[cross],candidate.col[cross])),shape=m.heat.shape).tocsr()
    local=m.heat-m.crossHeat
    available=np.maximum(0,.70-np.asarray(local.sum(0)).ravel())
    cross=cross.multiply(np.minimum(1,available/np.maximum(np.asarray(cross.sum(0)).ravel(),1e-20))[None,:]).tocsr()
    m.heat=local+cross;m.crossHeat=cross
    return dict(kind='full-room-occlusion-pair-receivers' if full_room else 'supported-two-object-proxy',chairTranslationM=delta.tolist(),retractM=retract,
                note='Only supported chair/table triangles occlude. Other room objects omitted consistently in all gap cases. Same-object heat is fixed; cross-object visibility and geometry recomputed with all pair receivers. Not the original full-room baseline.')

def run(name,half=False):
    spec=CASES[name];dest=ROOT/(name+('-half' if half else ''));dest.mkdir(parents=True,exist_ok=True)
    m,s,ids=setup();start=time.perf_counter()
    geometry=dict(kind='original-room',chairTranslationM=[0,0,0])
    if 'retractM' in spec:geometry=proxy_heat(m,s,ids,spec['retractM'],dest,spec.get('fullRoomOcclusion',False))
    mat=m.materials['table_wood'];mat.update({k:v for k,v in spec.items() if k in ['density','moistureRatio','activationEnergy','arrheniusA']})
    for n,(ix,g) in enumerate(m.groups):
        if len(ix) and (s['owner'][ix]==113).all():
            config=copy.deepcopy(g.c);config['material']=copy.deepcopy(mat)
            if 'legacyGates' in spec:config['legacyGates']=copy.deepcopy(spec['legacyGates'])
            m.groups[n]=(ix,SolidModel(config,g.s))
    m.baseMass=sum(g.initialMass for _,g in m.groups)
    dt=.0125 if half else .025;duration=240.;stride=round(.5/dt);m.c.update(dt=dt,duration=duration)
    original_cross=m.crossHeat.copy();original_heat=m.heat.copy()
    states=[];chars=[];rows=[];cross_j=np.zeros(m.N);cut=False
    for step in range(round(duration/dt)+1):
        if step%stride==0:
            states.append(m.fields().astype('f4'));rows.append(m.summary());char=np.zeros(m.N)
            for ix,g in m.groups:char[ix]=1-g.wood[:,0,0]/g.initial[:,0,0]
            chars.append(char)
        if step==round(duration/dt):break
        if not cut and step*dt>=spec.get('cutSeconds',float('inf')):
            m.heat-=m.crossHeat;m.crossHeat=m.crossHeat*0;cut=True
        m.step(dt);cross_j+=m.crossFeedback*s['area']*dt
        if step%(stride*120)==0:print(name,round(m.time,1),flush=True)
    a=np.asarray(states);table=s['owner']==113;fi=m.firstIgnition[table]
    table_rows=[next(o for o in r['objects'] if o['id']==113) for r in rows]
    hrr=np.array([r['hrrW'] for r in table_rows]);times=np.arange(len(rows))*.5
    mass_error=max(abs(r['massErrorKg']) for r in rows)
    assert np.isfinite(a).all() and mass_error<1e-7
    assert not m.pilotMask[table].any()
    assert np.all(s['owner'][s['edges'][:,0]]==s['owner'][s['edges'][:,1]])
    maxreturn=float(original_heat.sum(0).max());assert maxreturn<=.7000001
    assert rows[-1]['returnedEnergyJ']<=rows[-1]['releasedEnergyJ']*.700001
    if name=='no-cross':assert hrr.max()==0 and not (fi>=0).any()
    np.savez_compressed(dest/'material-states.npz',states=a,char=np.asarray(chars),**{k:s[k] for k in ['position','normal','area','owner']},
        part=m.material,sourcePatchIds=ids,firstIgnition=m.firstIgnition,pilot=m.pilotMask,time=times,crossReceivedJ=cross_j)
    save_npz(dest/'initial-heat.npz',original_heat);save_npz(dest/'initial-cross.npz',original_cross)
    write(dest/'materials.json',dict(materials=m.materials,config=m.c,spec=spec,geometry=geometry))
    report=dict(name=name,halfDt=half,spec=spec,geometry=geometry,rows=rows,events=m.events,seconds=time.perf_counter()-start,
        minimumSupportedSurfaceDistanceM=float(cKDTree(s['position'][table]).query(s['position'][~table])[0].min()),
        tableFirstIgnition=float(fi[fi>=0].min()) if (fi>=0).any() else None,
        tableIgnitedPatches=int((fi>=0).sum()),tableIgnitedAreaM2=float(s['area'][table][fi>=0].sum()),
        tableMaxTemperatureK=float(a[:,table,0].max()),tableMaxCrossFluxWm2=float(a[:,table,8].max()),
        tableCrossReceivedJ=float(cross_j[table].sum()),tablePeakHRRW=float(hrr.max()),
        tableReleasedKJ=float(np.sum((hrr[1:]+hrr[:-1])*.5*np.diff(times))/1000),tableFinalHRRW=float(hrr[-1]),
        lastSampleAbove1W=float(times[hrr>1][-1]) if (hrr>1).any() else None,
        tableAreaM2=float(s['area'][table].sum()),maxReturnFraction=maxreturn,maxMassErrorKg=mass_error,
        implementationHash=sha(Path(__file__)),inputHashes={f:sha(BASE/f) for f in ['surfaces.npz','heat.npz','overlay.npz']},
        stateHash=sha(dest/'material-states.npz'))
    write(dest/'solid-report.json',report)
    print('RESULT',name,{k:report[k] for k in ['tableFirstIgnition','tablePeakHRRW','tableIgnitedAreaM2','lastSampleAbove1W']},flush=True)

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('cases',nargs='+',choices=list(CASES));p.add_argument('--half',action='store_true');args=p.parse_args()
    for name in args.cases:run(name,args.half)
