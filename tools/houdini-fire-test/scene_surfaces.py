"""Gaussian-instance-supported patches on the actual reconstructed scene triangles."""
import hashlib
import json
from pathlib import Path
import numpy as np
from scipy.spatial import cKDTree

def sha(path):return hashlib.sha256(Path(path).read_bytes()).hexdigest()

def gaussians(path):
    with Path(path).open('rb') as f:
        names=[];count=None
        while True:
            line=f.readline().decode().strip()
            if line.startswith('element vertex'):count=int(line.split()[-1])
            if line.startswith('property float '):names.append(line.split()[-1])
            if line=='end_header':break
        offset=f.tell()
    data=np.memmap(path,dtype=[(n,'<f4') for n in names],mode='r',offset=offset,shape=(count,))
    return np.column_stack([data['x'],data['z'],-data['y']])

def build(config,output):
    import trimesh
    output=Path(output);output.mkdir(parents=True,exist_ok=True)
    root=Path(config['sceneRoot'])
    p=gaussians(root/'3dgs_explicit.ply')
    ids=np.load(root/'semantic_bridge_all/gaussian_instance_ids.npy')
    assert len(p)==len(ids)
    catalog=json.loads((root/'semantic_bridge_all/objects_material_catalog.json').read_text())
    objects={int(o['instance_id']):o for o in catalog if o['instance_id'] and int(o['instance_id']) in config['instances']}
    select=np.isin(ids,config['instances'])
    lower=p[select].min(axis=0)-.25;upper=p[select].max(axis=0)+.25
    local=(p>=lower).all(axis=1)&(p<=upper).all(axis=1)
    gi=np.flatnonzero(local);tree=cKDTree(p[local])
    mesh=trimesh.load(config['mesh'],process=False)
    center=mesh.triangles_center
    candidate=np.flatnonzero((center>=lower).all(axis=1)&(center<=upper).all(axis=1)&(mesh.area_faces>1e-8))
    distance,nearest=tree.query(center[candidate],k=5)
    nearestGlobal=gi[nearest];votes=ids[nearestGlobal]
    owners=votes[:,0];agreement=(votes==owners[:,None]).mean(axis=1)
    accept=np.isin(owners,config['instances'])&(distance[:,0]<config['maxGaussianDistance'])&(agreement>=config['minLabelAgreement'])
    # Never turn floor intersections into fuel based on nearby chair feet.
    accept &= center[candidate,1]>.08
    # Existing instance segmentation bleeds across contacting furniture. A chair
    # label inside either table's top slab is ambiguous, not proof of chair fuel.
    # Reject it rather than reassigning or generating missing geometry. These
    # scene-specific conservative exclusions are recorded in provenance.
    conflict=np.zeros(len(candidate),bool)
    for owner,o in objects.items():
        if o['object_name']!='table':continue
        cp=o['bbox_center'];top=o['bbox_max'][2]
        radial=np.linalg.norm(center[candidate][:,[0,2]]-[cp[0],-cp[1]],axis=1)
        conflict|=(owners!=owner)&(radial<.60)&(center[candidate,1]>top-.12)&(center[candidate,1]<top+.06)
    rejectedConflicts=int((accept&conflict).sum());accept &= ~conflict
    faceIds=candidate[accept];owners=owners[accept];nearestGlobal=nearestGlobal[accept,0];distances=distance[accept,0]
    positions=center[faceIds];normals=mesh.face_normals[faceIds].copy()
    for owner in np.unique(owners):
        mask=owners==owner;o=objects[int(owner)];a=np.asarray(o['bbox_center']);oc=np.array([a[0],a[2],-a[1]])
        radial=positions[mask]-oc
        # Use outward-from-instance orientation as a documented approximation.
        sign=np.where(np.sum(normals[mask]*radial,axis=1)<0,-1,1)
        normals[mask]*=sign[:,None]
    # Separate opposing normals in each spatial cell to avoid merging chair faces.
    normalClass=np.argmax(abs(normals),axis=1)*2+(normals[np.arange(len(normals)),np.argmax(abs(normals),axis=1)]<0)
    keys=np.column_stack([owners,np.floor(positions/config['patchSize']).astype(int),normalClass])
    _,inverse=np.unique(keys,axis=0,return_inverse=True)
    patches=[];faceToPatch=np.full(len(mesh.faces),-1,int)
    for group in range(inverse.max()+1):
        indices=np.flatnonzero(inverse==group);areas=mesh.area_faces[faceIds[indices]]
        centroid=np.average(positions[indices],axis=0,weights=areas)
        representative=indices[np.argmin(np.linalg.norm(positions[indices]-centroid,axis=1))]
        normal=np.average(normals[indices],axis=0,weights=areas);normal/=np.linalg.norm(normal)
        patches.append(dict(position=positions[representative],normal=normal,area=float(areas.sum()),
            owner=int(owners[representative]),face=int(faceIds[representative]),gaussian=int(nearestGlobal[representative]),distance=float(distances[representative])))
        faceToPatch[faceIds[indices]]=group
    # Only mesh-adjacent patches of the same object exchange lateral conduction.
    edges=faceToPatch[mesh.face_adjacency]
    valid=(edges>=0).all(axis=1)&(edges[:,0]!=edges[:,1]);edges=edges[valid]
    ownerArray=np.array([v['owner'] for v in patches])
    edges=edges[ownerArray[edges[:,0]]==ownerArray[edges[:,1]]]
    edges=np.unique(np.sort(edges,axis=1),axis=0)
    arrays={name:np.array([v[name] for v in patches]) for name in patches[0]}
    arrays['edges']=edges
    np.savez_compressed(output/'surfaces.npz',**arrays)
    # Full cropped geometry, including nonfuel surfaces, remains an occluder.
    crop=(center>=lower-.3).all(axis=1)&(center<=upper+np.array([.3,2.5,.3])).all(axis=1)
    mesh.submesh([np.flatnonzero(crop)],append=True).export(output/'occluders.ply')
    # Store selected original triangles, grouped by patch, for a conforming overlay.
    triangles=mesh.triangles[faceIds].astype('<f4')
    np.savez_compressed(output/'overlay.npz',triangles=triangles,patch=inverse)
    objectsList=[]
    for owner,o in objects.items():
        selected=ownerArray==owner
        objectsList.append(dict(id=owner,label=o['object_name'],material=o['material'],caption=o['caption'],
            materialProvenance='existing VLM inference; not measured',model=o.get('prediction_model'),
            patchCount=int(selected.sum()),supportedAreaM2=float(arrays['area'][selected].sum())))
    report=dict(schema='gs-supported-surfaces-v1',patches=len(patches),objects=objectsList,
        bounds=[lower.tolist(),upper.tolist()],meshFaces=int(len(mesh.faces)),acceptedFaces=len(faceIds),
        maxGaussianDistance=float(arrays['distance'].max()),minAgreement=config['minLabelAgreement'],rejectedContactConflicts=rejectedConflicts,
        contactExclusion='Non-table labels within radius 0.60 m of catalog table center, y in [table top - 0.12, table top + 0.06] are excluded as ambiguous; scene-specific conservative prior, no relabeling.',
        hashes={str(path):sha(path) for path in [root/'3dgs_explicit.ply',root/'semantic_bridge_all/gaussian_instance_ids.npy',root/'semantic_bridge_all/objects_material_catalog.json',Path(config['mesh'])]},
        caveats='Nearest-five label consensus is geometric association, not perfect segmentation. Unknown/unsupported faces do not emit. Outward normals use instance-center heuristic; reconstruction and labeling errors remain visible in overlay.')
    (output/'surfaces.json').write_text(json.dumps(report,indent=2),encoding='utf-8')
    print(json.dumps(report,ensure_ascii=False),flush=True)
    return arrays,report

if __name__=='__main__':
    c=json.loads(Path(__file__).with_name('scene_fire_config.json').read_text())
    build(c,'D:/interiorgs_data/houdini-gs/scene-fire')
