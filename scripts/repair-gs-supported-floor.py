"""Evidence-gated floor repair: no changes at or above the 5cm collision band.

Infer a near-horizontal plane from multi-camera median-depth floor observations.
Only snap existing near-floor vertices or add missing floor cells when at least
three translated camera positions support that plane. Never fill unknown cells.
"""
import json,runpy,shutil
from pathlib import Path
import numpy as np
import open3d as o3d
from scipy.stats import binned_statistic

F=runpy.run_path(str(Path(__file__).with_name('fuse-gs-mesh-depth.py')))
SOURCE=Path('tmp/gs-mesh-validation/office_01-v4/gaustudio-median').resolve()
OUT=Path('tmp/gs-mesh-validation/office_01-v5/supported-floor').resolve()
STEP=.06;LOW=np.array([-4.,-4.]);SHAPE=(280,250)

def main():
    OUT.mkdir(parents=True,exist_ok=True)
    manifest=json.loads((SOURCE/'manifest.json').read_text());pose_maps={}
    for i,frame in enumerate(manifest['frames']):
        if frame['split']!='fusion':continue
        k,c=F['calibration'](frame);d=F['read_depth'](SOURCE,frame)[::3,::3]
        yy,xx=np.mgrid[:frame['height']:3,:frame['width']:3]
        ray=np.stack([(xx-k[0,2])/k[0,0],(yy-k[1,2])/k[1,1],np.ones_like(d)],-1)@c[:3,:3].T
        p=ray*d[...,None]+c[:3,3]
        # Downward rays; ignore grazing observations and near-surface cameras.
        valid=(d>.3)&(d<6)&(np.abs(p[...,1])<.07)&(ray[...,1]/np.linalg.norm(ray,axis=-1)<-.35)
        p=p[valid];grid=np.floor((p[:,[0,2]]-LOW)/STEP).astype(int)
        valid=(grid>=0).all(1)&(grid[:,0]<SHAPE[0])&(grid[:,1]<SHAPE[1]);p=p[valid];grid=grid[valid]
        ids=grid[:,0]*SHAPE[1]+grid[:,1]
        if not len(ids):continue
        unique,inv,count=np.unique(ids,return_inverse=True,return_counts=True)
        med=binned_statistic(inv,p[:,1],statistic='median',bins=np.arange(len(unique)+1)-.5).statistic
        enough=count>=3;key=tuple(np.round(c[:3,3],1));entry=pose_maps.setdefault(key,np.full(SHAPE[0]*SHAPE[1],np.nan))
        entry[unique[enough]]=med[enough]
        if i%80==0:print('Processed observations',i,flush=True)
    values=np.stack(list(pose_maps.values()));votes=np.isfinite(values).sum(0)
    import warnings
    with warnings.catch_warnings():
        warnings.simplefilter('ignore',RuntimeWarning)
        heights=np.nanmedian(values,axis=0);spread=np.nanmedian(np.abs(values-heights),axis=0)
    stable=(votes>=3)&(spread<.008)&(np.abs(heights)<.035)
    gx,gz=np.unravel_index(np.flatnonzero(stable),SHAPE);points=np.stack([LOW[0]+(gx+.5)*STEP,heights[stable],LOW[1]+(gz+.5)*STEP],1)
    cloud=o3d.geometry.PointCloud(o3d.utility.Vector3dVector(points));o3d.utility.random.seed(20260915)
    plane,inliers=cloud.segment_plane(distance_threshold=.012,ransac_n=3,num_iterations=1000)
    plane=np.array(plane);plane*=np.sign(plane[1]);assert plane[1]>.995
    allx,allz=np.indices(SHAPE);coords=np.stack([LOW[0]+(allx+.5)*STEP,LOW[1]+(allz+.5)*STEP],-1).reshape(-1,2)
    ph=-(plane[0]*coords[:,0]+plane[2]*coords[:,1]+plane[3])/plane[1]
    support=(np.sum(np.isfinite(values)&(np.abs(values-ph)<.015),axis=0)>=3)&stable&(np.abs(heights-ph)<.012)
    mesh=o3d.io.read_triangle_mesh(str(SOURCE/'room_mesh.ply'));mesh.compute_vertex_normals()
    v=np.asarray(mesh.vertices).copy();faces=np.asarray(mesh.triangles).copy();original=v.copy()
    grid=np.floor((v[:,[0,2]]-LOW)/STEP).astype(int);inside=(grid>=0).all(1)&(grid[:,0]<SHAPE[0])&(grid[:,1]<SHAPE[1])
    ids=np.clip(grid[:,0],0,SHAPE[0]-1)*SHAPE[1]+np.clip(grid[:,1],0,SHAPE[1]-1)
    target=-(plane[0]*v[:,0]+plane[2]*v[:,2]+plane[3])/plane[1]
    change=inside&support[ids]&(np.abs(v[:,1]-target)<.025)&(v[:,1]<.04)&(target<.04)&(np.abs(np.asarray(mesh.vertex_normals)[:,1])>.7)
    protected=np.unique(faces[(original[faces,1]>=.04).any(1)])
    change[protected]=False
    v[change,1]=target[change]
    # Fill only small cells lacking a centre surface, with all four corners
    # supported by nearby cells. Existing above-floor geometry is untouched.
    scene=o3d.t.geometry.RaycastingScene();scene.add_triangles(o3d.t.geometry.TriangleMesh.from_legacy(mesh))
    origins=np.column_stack([coords[:,0],np.full(len(coords),.045),coords[:,1]])
    rays=np.column_stack([origins,np.tile([0,-1,0],(len(coords),1))]).astype(np.float32)
    hit=scene.cast_rays(o3d.core.Tensor(rays))['t_hit'].numpy();missing=~np.isfinite(hit)
    support2=support.reshape(SHAPE);interior=support2.copy()
    for dx,dz in [(1,0),(-1,0),(0,1),(0,-1)]:interior&=np.roll(support2,(dx,dz),(0,1))
    interior[[0,-1],:]=False;interior[:,[0,-1]]=False
    fill=np.flatnonzero(missing&interior.reshape(-1)&(np.abs(ph)<.035));added=[];added_faces=[]
    for index in fill:
        x,z=coords[index];start=len(v)+len(added)
        for dx,dz in [(-.5,-.5),(-.5,.5),(.5,.5),(.5,-.5)]:
            px,pz=x+dx*STEP,z+dz*STEP;py=-(plane[0]*px+plane[2]*pz+plane[3])/plane[1];added.append([px,py,pz])
        added_faces.extend([[start,start+1,start+2],[start,start+2,start+3]])
    vertices=np.vstack([v,np.array(added).reshape(-1,3)]);triangles=np.vstack([faces,np.array(added_faces,dtype=int).reshape(-1,3)])
    # All changes remain strictly below the collision audit's lower boundary.
    assert np.array_equal(v[original[:,1]>=.04],original[original[:,1]>=.04])
    assert np.array_equal(v[protected],original[protected])
    assert not added or np.max(np.array(added)[:,1])<.04
    mesh=o3d.geometry.TriangleMesh(o3d.utility.Vector3dVector(vertices),o3d.utility.Vector3iVector(triangles));mesh.compute_vertex_normals()
    o3d.io.write_triangle_mesh(str(OUT/'room_mesh.ply'),mesh);shutil.copyfile(SOURCE/'room_mesh.ply',OUT/'room_mesh_raw.ply');F['write_glb'](OUT/'room_mesh.glb',mesh)
    for f in manifest['frames']:f['file']=str((SOURCE/f['file']).resolve())
    (OUT/'manifest.json').write_text(json.dumps(manifest,indent=2));shutil.copytree(SOURCE/'rgb',OUT/'rgb',dirs_exist_ok=True)
    report=json.loads((SOURCE/'report.json').read_text());report['raw']=report['mesh'];report['mesh']=F['mesh_stats'](mesh)
    report['floor_repair']=dict(plane=plane.tolist(),translated_positions=len(pose_maps),supported_cells=int(support.sum()),snapped_vertices=int(change.sum()),added_cells=len(fill),
        maximum_snap=float(np.abs(v[:,1]-original[:,1]).max()),cell_size=STEP,min_camera_votes=3,
        limitation='Assumes one dominant near-horizontal floor. Source is same-GS depth, not independently confirmed floor. Patches may overlap neighbouring triangles and do not guarantee watertightness. All changed vertices below 4cm.')
    report['validation']=F['validate'](OUT,manifest['frames'],mesh)
    (OUT/'report.json').write_text(json.dumps(report,indent=2));np.savez_compressed(OUT/'floor-evidence.npz',coords=coords,votes=votes,support=support,median=heights,plane_height=ph,added_cells=fill)
    print(report['floor_repair'],flush=True)

if __name__=='__main__':main()
