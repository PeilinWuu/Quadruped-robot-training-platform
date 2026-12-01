"""Pair the two-object solid experiment with GS nodes and Pyro sources."""
import json
import sys
from pathlib import Path
import numpy as np
from chair_material_study import BASE, write, sha

ROOT=BASE.parent/'chair-table-v1';OUT=ROOT/'spread'

def prepare(surface_sources=None):
    import io,zipfile
    from PIL import Image
    from scene_surfaces import gaussians
    from scipy.spatial import cKDTree
    a=np.load(OUT/'material-states.npz');positions=[];normals=[];owners=[];patches=[]
    if surface_sources is None:surface_sources=[(116,BASE.parent/'chair-material-v1/chair116-material'),(113,BASE.parent/'gs-generalization-v2/table113-edge')]
    selected_owners=sorted(int(v) for v in np.unique(a['owner']))
    for owner,folder in surface_sources:
        old=folder if isinstance(folder,dict) else np.load(folder/'solid.npz');ix=np.flatnonzero(a['owner']==owner)
        _,near=cKDTree(a['position'][ix]).query(old['position'])
        positions.extend(old['position']);normals.extend(old['normal']);owners.extend([owner]*len(near));patches.extend(ix[near])
    # Preserve every supported thermal patch, even if the older dense surface
    # missed it. This avoids losing an ignited tiny table fragment during pairing.
    missing=np.setdiff1d(np.arange(len(a['area'])),np.unique(patches))
    positions.extend(a['position'][missing]);normals.extend(a['normal'][missing]);owners.extend(a['owner'][missing]);patches.extend(missing)
    pos=np.asarray(positions);normal=np.asarray(normals);owner=np.asarray(owners);patch=np.asarray(patches);states=a['states'][:,patch]
    occ=states[:,:,1]/states[0,:,1]
    np.savez_compressed(OUT/'solid.npz',position=pos,normal=normal,owner=owner,materialPatch=patch,occupancy=occ,
        temperature=states[:,:,0],burning=states[:,:,6]>0,seed=a['pilot'][patch],lower=pos[:,1]<.32,
        firstIgnition=a['firstIgnition'][patch],time=a['time'])
    debug=np.stack([(states[:,:,6]>0).astype('u1'),np.rint(occ*255).astype('u1')],axis=-1)
    (OUT/'solid-debug.bin').write_bytes(debug.tobytes())
    temp=np.rint(np.clip(states[:,:,0],0,65535)).astype('<u2');(OUT/'solid-temperature.bin').write_bytes(temp.tobytes())
    partnames=list(dict.fromkeys(['seat_cover_foam','wood_back','wood_frame','table_wood',*map(str,a['part'])]))
    write(OUT/'solid-debug.json',dict(position=pos.tolist(),owner=owner.tolist(),frames=len(states),sha256=sha(OUT/'solid-debug.bin'),motion=None,
        temperatureFile='solid-temperature.bin',temperatureHash=sha(OUT/'solid-temperature.bin'),
        materials=[partnames.index(str(n)) for n in a['part'][patch]],materialNames=partnames))
    scene=Path('D:/interiorgs_data/office_01')
    xyz=gaussians(scene/'3dgs_explicit.ply')
    ids=np.load(scene/'semantic_bridge_all/gaussian_instance_ids.npy')
    with zipfile.ZipFile(scene/'scene_yup.sog') as z:
        meta=json.loads(z.read('meta.json'))
        low=np.asarray(Image.open(io.BytesIO(z.read('means_l.webp')))).reshape(-1,4)[:meta['count'],:3].astype(np.uint16)
        high=np.asarray(Image.open(io.BytesIO(z.read('means_u.webp')))).reshape(-1,4)[:meta['count'],:3].astype(np.uint16)
    q=(high*256+low)/65535;log=np.array(meta['means']['mins'])+q*(np.array(meta['means']['maxs'])-meta['means']['mins']);decoded=np.sign(log)*np.expm1(abs(log))
    dist,nearest=cKDTree(xyz).query(decoded,k=2);gsowner=ids[nearest[:,0]]
    confident=(dist[:,0]<.003)&((gsowner==ids[nearest[:,1]])|(dist[:,1]>dist[:,0]+.002))
    width=1024;height=int(np.ceil(meta['count']/width));mapping=np.zeros(width*height,dtype='<f4');matches={}
    for o in selected_owners:
        candidates=np.flatnonzero((gsowner==o)&confident);nodes=np.flatnonzero(owner==o)
        nd,ni=cKDTree(pos[nodes]).query(decoded[candidates]);accepted=candidates[nd<.08]
        mapping[accepted]=nodes[ni[nd<.08]]+1;matches[o]=len(accepted)
    assert np.all(np.isin(gsowner[mapping[:meta['count']]>0],selected_owners))
    (OUT/'damage-map.bin').write_bytes(mapping.tobytes());fuel=(1-a['char'][:,patch]).astype('<f4');(OUT/'damage-fuel.bin').write_bytes(fuel.tobytes())
    write(OUT/'damage.json',dict(schema='gs-index-damage-v1',count=meta['count'],mapDimensions=[width,height],nodeCount=len(pos),frames=len(states),
        mapHash=sha(OUT/'damage-map.bin'),fuelHash=sha(OUT/'damage-fuel.bin'),solidHash=sha(OUT/'solid.npz'),sceneHash=sha(scene/'scene_yup.sog'),
        matchedGaussians=sum(matches.values()),matchesByObject=matches,semanticCandidates=int(np.isin(gsowner,selected_owners).sum()),unrelatedMapped=0,
        instances=selected_owners,rules='Surface conversion changes RGB only; fixed Gaussian position, covariance and alpha.',
        rows=[dict(frame=i,damage=float(1-v.mean()),surfaceChar=float(1-fuel[i].mean())) for i,v in enumerate(occ)]))
    counts=np.bincount(patch,minlength=len(a['area']));assert (counts>0).all()
    write(ROOT/'pairing.json',dict(passed=True,sourceNodes=len(pos),thermalPatches=len(a['area']),supplementedPatches=missing.tolist(),
        coveredPatches=len(np.unique(patch)),matchesByObject=matches,unrelatedMapped=0,staticGeometry=True))
    print('PAIRED',len(pos),matches,flush=True)

def sources():
    import chair_material_study as chair
    chair.OUT=OUT;chair.sources()
    m=json.loads((OUT/'source_manifest.json').read_text());r=json.loads((OUT/'solid-report.json').read_text())
    control_path=ROOT/'no-cross/solid-report.json'
    control=json.loads(control_path.read_text()) if control_path.exists() else None
    for row in m['rows']:
        state=r['rows'][row['solidIndex']];row['objects']=state['objects']
        row['tableBurningAreaM2']=next(o['burningAreaM2'] for o in state['objects'] if o['id']==113)
    m.update(pairStudy=True,instances=[113,116],tableFirstIgnition=r['tableFirstIgnition'],tableIgnitedAreaM2=r['tableIgnitedAreaM2'],
             heatModel='Visibility-aware bounded reduced radiation/plume transfer; not gas-to-solid CFD.')
    if control is not None and control.get('spec')=={**r.get('spec',{}),'cutSeconds':0.}:
        m['noCrossControl']={k:control[k] for k in ['tableFirstIgnition','tableMaxTemperatureK','tablePeakHRRW']}
    elif control is not None:
        m['historicalNoCrossControl']={k:control[k] for k in ['tableFirstIgnition','tableMaxTemperatureK','tablePeakHRRW']}
    write(OUT/'source_manifest.json',m)

if __name__=='__main__':globals()[sys.argv[1]]()
