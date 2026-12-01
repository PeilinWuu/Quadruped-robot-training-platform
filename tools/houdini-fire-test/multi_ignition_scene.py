"""Art-directed multi-ignition vignette on the existing central dining group.

Keep the established chair116/table113 story. Transfer chair material histories
onto real surfaces of two other chairs using their orientation toward the table.
The extra ignition times are explicit scenario inputs, not predicted spread.
"""
import argparse
import json
from pathlib import Path
import numpy as np
from chair_material_study import write,sha

ROOT=Path('D:/interiorgs_data/houdini-gs/multi-ignition-v1')
OUT=ROOT/'central-table'
BASE=ROOT.parent/'chair-table-front-v1/spread'
CHAIRS=[(117,2.,.8),(115,3.5,.65)]


def prepare():
    from scipy.spatial import cKDTree
    import chair_table_assets as assets
    import gs_generalization as geom
    OUT.mkdir(parents=True,exist_ok=True)
    with np.load(BASE/'material-states.npz') as z:a={k:z[k].copy() for k in z.files}
    surface=np.load(ROOT.parent/'scene-fire/surfaces.npz')
    base_nodes=np.flatnonzero(a['owner']==116)
    table_center=a['position'][a['owner']==113][:,[0,2]].mean(0)

    def local_frame(p):
        c=p[:,[0,2]].mean(0);forward=table_center-c;forward/=np.linalg.norm(forward)
        right=np.array([forward[1],-forward[0]])
        return np.column_stack(((p[:,[0,2]]-c)@right,p[:,1],(p[:,[0,2]]-c)@forward))

    reference=local_frame(a['position'][base_nodes]);tree=cKDTree(reference)
    records=[dict(id=116,label='左侧座椅',ignitionSeconds=0.,source='existing chair material timeline'),
             dict(id=113,label='中央圆桌',ignitionSeconds=4.,source='existing chair-exposure-triggered tabletop front')]
    sources=[(116,ROOT.parent/'chair-material-v1/chair116-material'),(113,ROOT.parent/'gs-generalization-v2/table113-edge')]
    for owner,delay,gain in CHAIRS:
        idx=np.flatnonzero(surface['owner']==owner);p=surface['position'][idx]
        distance,nearest=tree.query(local_frame(p));near=base_nodes[nearest]
        shift=round(delay*24);time_index=np.maximum(np.arange(289)-shift,0)
        states=a['states'][time_index][:,near].copy()
        states[:,:,5]*=gain;states[:,:,10]*=gain
        char=a['char'][time_index][:,near].copy()
        first=a['firstIgnition'][near].copy();first=np.where(first>=0,first+delay*12,-1)
        pilot=a['pilot'][near].copy()
        if not pilot.any():raise RuntimeError('Transferred chair has no supported ignition point')
        # This is a per-surface history transfer, never a copied floating plume.
        additions=dict(position=p,normal=surface['normal'][idx],area=surface['area'][idx],owner=np.full(len(idx),owner),
            part=a['part'][near],sourcePatchIds=idx,firstIgnition=first,pilot=pilot,crossReceivedJ=np.zeros(len(idx)))
        for key,value in additions.items():a[key]=np.concatenate((a[key],value),axis=0)
        a['states']=np.concatenate((a['states'],states),axis=1);a['char']=np.concatenate((a['char'],char),axis=1)
        case=f'multi-chair{owner}';geom.CASES[case]=(owner,'seat',0,False);dense=geom.geometry(case)
        sources.append((owner,dense))
        records.append(dict(id=owner,label='右侧座椅' if owner==117 else '桌后座椅',ignitionSeconds=delay,
            source='independent scenario ignition; same assumed chair material history transferred in object coordinates',
            sourceGain=gain,seedPosition=np.average(p[pilot],axis=0).tolist(),transferDistanceP95M=float(np.quantile(distance,.95))))
    np.savez_compressed(OUT/'material-states.npz',**a)
    recipe=dict(schema='multi-ignition-scene-v1',objects=records,unburnedNeighbor=114,
        intent='Three staggered seat ignitions around one existing table, plus the established table front. Keep surrounding furniture and circulation paths unburned.',
        scope='Visual scenario, not a reconstruction of an accident, calibrated ignition prediction or gas-to-solid thermal feedback.',
        baseMaterialHash=sha(BASE/'material-states.npz'),implementationHash=sha(Path(__file__)))
    write(OUT/'materials.json',recipe)
    rows=[]
    for i,t in enumerate(a['time']):
        objects=[]
        for o in records:
            keep=a['owner']==o['id'];burning=a['states'][i,keep,6]>0
            objects.append(dict(id=o['id'],label=o['label'],hrrW=float(a['states'][i,keep,5]@a['area'][keep]),
                maxTemperatureK=float(a['states'][i,keep,0].max()),burningAreaM2=float(a['area'][keep][burning].sum())))
        rows.append(dict(time=float(t),hrrW=sum(o['hrrW'] for o in objects),objects=objects))
    write(OUT/'solid-report.json',dict(rows=rows,spec=recipe))
    assets.ROOT=ROOT;assets.OUT=OUT;assets.prepare(sources)
    print('MULTI PREPARED',records,flush=True)


def sources():
    import chair_material_study as chair
    chair.OUT=OUT;chair.sources()
    m=json.loads((OUT/'source_manifest.json').read_text());r=json.loads((OUT/'solid-report.json').read_text())
    for row in m['rows']:row['objects']=r['rows'][row['solidIndex']]['objects']
    m.update(visualFront=True,multiIgnition=r['spec'],instances=[o['id'] for o in r['spec']['objects']],pairStudy=False,
        heatModel='Original table front plus two explicit independent seat ignitions; not predicted multi-object thermal spread.')
    write(OUT/'source_manifest.json',m)
    from chair_surface_patches import run
    run(OUT,289)


if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('stage',choices=['prepare','sources']);args=p.parse_args();globals()[args.stage]()
