"""Bounded surface smoothing candidate; no hole filling or small-part deletion."""
import argparse
import json
import runpy
import shutil
from pathlib import Path
import numpy as np
import open3d as o3d

F=runpy.run_path(str(Path(__file__).with_name('fuse-gs-mesh-depth.py')))


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('input',type=Path);p.add_argument('output',type=Path)
    p.add_argument('--iterations',type=int,default=3);p.add_argument('--max-move',type=float,default=.015)
    p.add_argument('--triangles',type=int,help='Optional QEM simplification; requires separate geometry/collision validation')
    p.add_argument('--preserve-small-components',action='store_true',help='Keep components below 10,000 faces exactly; simplify larger ones independently')
    a=p.parse_args();root=a.output.resolve();root.mkdir(parents=True,exist_ok=True)
    mesh=o3d.io.read_triangle_mesh(str(a.input/'room_mesh.ply'));original=np.asarray(mesh.vertices).copy()
    smooth=mesh.filter_smooth_taubin(number_of_iterations=a.iterations)
    move=np.asarray(smooth.vertices)-original;length=np.linalg.norm(move,axis=1)
    bounded=move*np.minimum(1,a.max_move/np.maximum(length,1e-12))[:,None]
    # Open boundaries remain fixed: thin fragments and hole contours do not drift.
    f=np.asarray(mesh.triangles);edges=np.sort(np.concatenate([f[:,[0,1]],f[:,[1,2]],f[:,[2,0]]]),axis=1)
    unique,count=np.unique(edges,axis=0,return_counts=True);boundary=np.unique(unique[count!=2]);bounded[boundary]=0
    mesh.vertices=o3d.utility.Vector3dVector(original+bounded);mesh.compute_vertex_normals()
    assert np.max(np.linalg.norm(np.asarray(mesh.vertices)-original,axis=1))<=a.max_move+1e-8
    assert np.array_equal(np.asarray(mesh.triangles),f)
    pre_simplification_faces=len(f)
    if a.triangles:
        if a.preserve_small_components:
            labels,sizes,_=mesh.cluster_connected_triangles();labels=np.asarray(labels);sizes=np.asarray(sizes)
            small=sizes[labels]<10000
            preserved=mesh.select_by_index(np.unique(f[small]).tolist())
            large_total=int((~small).sum());budget=max(1000,a.triangles-int(small.sum()))
            for label in np.flatnonzero(sizes>=10000):
                part=mesh.select_by_index(np.unique(f[labels==label]).tolist())
                target=max(1000,int(budget*sizes[label]/large_total))
                preserved+=part.simplify_quadric_decimation(target,maximum_error=.0001,boundary_weight=10)
            mesh=preserved
        else:
            mesh=mesh.simplify_quadric_decimation(a.triangles,maximum_error=.0001,boundary_weight=10)
        mesh.compute_vertex_normals()
    o3d.io.write_triangle_mesh(str(root/'room_mesh.ply'),mesh)
    shutil.copyfile(a.input/'room_mesh.ply',root/'room_mesh_raw.ply')
    F['write_glb'](root/'room_mesh.glb',mesh)
    manifest=json.loads((a.input/'manifest.json').read_text(encoding='utf-8'))
    for frame in manifest['frames']:frame['file']=str((a.input/frame['file']).resolve())
    (root/'manifest.json').write_text(json.dumps(manifest,indent=2),encoding='utf-8')
    shutil.copytree(a.input/'rgb',root/'rgb',dirs_exist_ok=True)
    report=json.loads((a.input/'report.json').read_text())
    report['raw']=report['mesh'];report['mesh']=F['mesh_stats'](mesh)
    report['postprocessing']=dict(method='Taubin with fixed boundary vertices',iterations=a.iterations,max_displacement=a.max_move,
        smoothing_actual_max=float(np.linalg.norm(bounded,axis=1).max()),fixed_boundary_vertices=len(boundary),
        topology_unchanged=not bool(a.triangles),pre_simplification_faces=pre_simplification_faces,
        simplification_target=a.triangles,simplification_quadric_error=.0001 if a.triangles else None,
        preserve_components_below_faces=10000 if a.preserve_small_components else None,
        warning='Smoothing displacement bound does not bound QEM geometric error; separately evaluate simplified output.')
    report['validation']=F['validate'](root,manifest['frames'],mesh)
    (root/'report.json').write_text(json.dumps(report,indent=2),encoding='utf-8')
    print(report['postprocessing'],flush=True)


if __name__=='__main__':main()
