"""Art-directed finite tabletop fuel front, triggered by chair heat exposure.

This is a visual production model, not validated wood pyrolysis or two-way CFD.
Reuses the actual supported GS surfaces and original chair material history.
"""
import argparse,copy,json
from pathlib import Path
import numpy as np
from chair_material_study import write,sha,TOOLS

ROOT=Path('D:/interiorgs_data/houdini-gs/chair-table-front-v1')
OUT=ROOT/'spread'
BASE=ROOT.parent/'chair-table-easy-v1/easy'

def prepare():
    from scipy.spatial import cKDTree
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import dijkstra
    OUT.mkdir(parents=True,exist_ok=True)
    with np.load(BASE/'material-states.npz') as z:a={k:z[k].copy() for k in z.files}
    a['time']=a['time'][:289];a['states']=a['states'][:289];a['char']=a['char'][:289]
    pos=a['position'];table=a['owner']==113;top=table&(pos[:,1]>.64)&(a['normal'][:,1]>.25)
    nodes=np.flatnonzero(top);points=pos[nodes]
    # Trigger at a cumulative dose at the actual first-ignited table edge.
    oldfirst=a['firstIgnition'];hot=np.flatnonzero(table&(oldfirst>=0))
    receiver=hot[np.argmin(oldfirst[hot])]
    dose=np.cumsum(np.maximum(a['states'][:,receiver,8],0))*.5
    threshold=float(dose[96]);hit=np.flatnonzero((dose>=threshold)&(dose>0))
    if not len(hit):raise RuntimeError('Chair has not delivered the required heat exposure')
    start=float(a['time'][hit[0]])
    seed=int(cKDTree(points).query(pos[receiver])[1])
    edges=np.array(list(cKDTree(points).query_pairs(.115)),dtype=int)
    distance=np.linalg.norm(points[edges[:,0]]-points[edges[:,1]],axis=1)
    graph=coo_matrix((np.r_[distance,distance],(np.r_[edges[:,0],edges[:,1]],np.r_[edges[:,1],edges[:,0]])),shape=(len(nodes),)*2).tocsr()
    travel=dijkstra(graph,indices=seed)
    speed=.012 # metres per material-model second = .144 m per playback second
    arrival=start+travel/speed
    reached=np.isfinite(arrival);coverage=float(a['area'][nodes[reached]].sum()/a['area'][nodes].sum())
    if coverage<.85:raise RuntimeError(f'Tabletop supported graph disconnected: {coverage}')
    # Finite combustible top finish; no artificial heating of the whole table.
    age=a['time'][:,None]-arrival[None,:]
    ramp=np.clip(age/8,0,1);inventory=np.clip(1-np.maximum(age,0)/150,0,1)
    burning=(age>0)&(inventory>0)
    flux=240000*ramp*np.minimum(inventory*2,1)*burning
    a['states'][:,table,4:]=0;a['char'][:,table]=0;a['firstIgnition'][table]=-1
    a['states'][:,table,0]=293.15
    a['states'][:,nodes,0]=293.15+650*ramp*burning
    a['states'][:,nodes,1]=a['states'][0,nodes,1][None,:]*inventory
    a['states'][:,nodes,5]=flux;a['states'][:,nodes,6]=burning
    a['states'][:,nodes,10]=flux/18000000*.025
    a['char'][:,nodes]=np.clip(np.maximum(age,0)/55,0,.95)
    a['firstIgnition'][nodes]=np.where(reached,arrival,-1)
    np.savez_compressed(OUT/'material-states.npz',**a)
    old=json.loads((BASE/'solid-report.json').read_text());rows=copy.deepcopy(old['rows'][:289])
    area=a['area'];table_hrr=(flux*area[nodes]).sum(1)
    for i,row in enumerate(rows):
        obj=next(o for o in row['objects'] if o['id']==113)
        obj.update(hrrW=float(table_hrr[i]),maxTemperatureK=float(a['states'][i,table,0].max()),burningAreaM2=float(area[nodes][burning[i]].sum()))
        row['hrrW']=sum(o['hrrW'] for o in row['objects'])
        # Do not carry the old thermal model's mass/energy ledger into an
        # art-directed source timeline that did not solve those equations.
        row['objects']=[{k:o[k] for k in ('id','hrrW','maxTemperatureK','burningAreaM2')} for o in row['objects']]
        rows[i]={k:row[k] for k in ('time','hrrW','objects')}
    recipe=dict(kind='chair-exposure-triggered-tabletop-front',hypothesis='A finite combustible surface finish on the tabletop; spatial propagation is art-directed, not calibrated wood burning.',
        triggerReceiver=int(receiver),triggerDoseJm2=threshold,triggerTimeModelSeconds=start,
        doseSelection='Threshold chosen from the chair exposure at model time 48 s for a visible delayed transfer.',
        seedPosition=points[seed].tolist(),graphRadiusM=.115,frontSpeedMPerModelSecond=speed,
        peakVisualFluxWm2=240000,burnDurationModelSeconds=150,reachableTopAreaFraction=coverage,
        topAreaM2=float(area[nodes].sum()),sourceClockSpeed=12)
    report=dict(name='spread',spec=recipe,geometry={'kind':'original-room'},rows=rows,
        tableFirstIgnition=start,tableIgnitedAreaM2=float(area[nodes[reached]].sum()),tablePeakHRRW=float(table_hrr.max()),
        tableFinalHRRW=float(table_hrr[-1]),tableTopArrivalRange=[float(arrival[reached].min()),float(arrival[reached].max())],
        scope='Visual source model; table heat and HRR are artistic proxies. Chair timeline is reused. Not a conserved coupled thermal solution.',
        inputHash=sha(BASE/'material-states.npz'),implementationHash=sha(Path(__file__)))
    write(OUT/'solid-report.json',report);write(OUT/'materials.json',dict(recipe=recipe,chairMaterialSource=str(BASE/'materials.json')))
    import chair_table_assets as assets
    assets.ROOT=ROOT;assets.OUT=OUT;assets.prepare()
    print('PREPARED',recipe,'last table kW',table_hrr[-1]/1000,flush=True)

def sources():
    import chair_table_assets as assets
    assets.ROOT=ROOT;assets.OUT=OUT;assets.sources()
    m=json.loads((OUT/'source_manifest.json').read_text())
    m.update(visualFront=True,heatModel='Chair-exposure trigger plus finite tabletop surface front; art-directed, not two-way CFD.',
             note='Chair material clock reused at 12x; tabletop propagation/flux is a visual production assumption.')
    write(OUT/'source_manifest.json',m)

def export(pyro_name='pyro',volume_name='volume',cell_size=.025,stride=2):
    import sys,hou
    hip=OUT/pyro_name/'chair_material.hipnc'
    hou.setUpdateMode(hou.updateMode.Manual);hou.hipFile.load(str(hip),suppress_save_prompt=True,ignore_load_warnings=True)
    bake=hou.node('/obj/Flame_with_Smoke/pyrobakevolume1');bake.parm('kfire').set(120.)
    bake.parm('firecolorramp').set(hou.Ramp((hou.rampBasis.Linear,)*3,(0.,.810599,1.),((1.,.32,.025),(.08,.009,.0005),(0.,0.,0.))))
    hou.hipFile.save(str(hip))
    report=json.loads((OUT/pyro_name/'report.json').read_text());m=report['solid_source'];fields=['density','flame','fuel_mask']
    scales=[max(.01,report['fieldRanges'][f][1]*1.01) for f in fields]
    sys.argv=['export_browser.py',str(OUT/pyro_name),'--first','1','--last',str(len(report['frames'])),'--stride',str(stride),
      '--cell-size',str(cell_size),'--output',str(OUT/volume_name),'--lower',*map(str,m['gasLower']),'--upper',*map(str,m['gasUpper']),
      '--translation','0','0','0','--fields',*fields,'--field-scales',*map(str,scales),'--bake-hip',str(hip),'--display-exposure','.7']
    exec(compile((TOOLS/'export_browser.py').read_text(),str(TOOLS/'export_browser.py'),'exec'),{'__name__':'__main__'})
    meta=json.loads((OUT/volume_name/'metadata.json').read_text());assert max(max(f['clippedFraction']) for f in meta['frames'])==0
    print('EXPORT VERIFIED',len(meta['frames']),flush=True)

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('stage',choices=['prepare','sources','export'])
    p.add_argument('--pyro',default='pyro');p.add_argument('--volume',default='volume')
    p.add_argument('--cell-size',type=float,default=.025);p.add_argument('--stride',type=int,default=2)
    p.add_argument('--case-directory',type=Path)
    args=p.parse_args()
    if args.case_directory:OUT=args.case_directory.resolve()
    if args.stage=='export':export(args.pyro,args.volume,args.cell_size,args.stride)
    else:globals()[args.stage]()
