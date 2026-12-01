"""Separate floor and obstacle triangle sources at a documented 4cm boundary.

Keeps every V3 triangle reaching the obstacle band unchanged, and uses the
evidence-repaired V4 floor below 4cm. Boundary is not stitched or watertight.
"""
import json,runpy,shutil
from pathlib import Path
import numpy as np
import open3d as o3d
F=runpy.run_path(str(Path(__file__).with_name('fuse-gs-mesh-depth.py')))
BASE=Path('tmp/gs-mesh-validation/office_01-v3/final-dense').resolve()
FLOOR=Path('tmp/gs-mesh-validation/office_01-v5/supported-floor').resolve()
OUT=Path('tmp/gs-mesh-validation/office_01-v5/hybrid').resolve();OUT.mkdir(parents=True,exist_ok=True)
parts=[];counts=[]
for path,floor in [(BASE,False),(FLOOR,True)]:
    mesh=o3d.io.read_triangle_mesh(str(path/'room_mesh.ply'));v=np.asarray(mesh.vertices);f=np.asarray(mesh.triangles)
    low=(v[f,1]<.04).all(1);keep=low if floor else ~low
    counts.append(int(keep.sum()));mesh.remove_triangles_by_mask(~keep);mesh.remove_unreferenced_vertices();parts.append(mesh)
mesh=parts[0]+parts[1];mesh.compute_vertex_normals()
o3d.io.write_triangle_mesh(str(OUT/'room_mesh.ply'),mesh);shutil.copyfile(BASE/'room_mesh.ply',OUT/'room_mesh_raw.ply');F['write_glb'](OUT/'room_mesh.glb',mesh)
manifest=json.loads((BASE/'manifest.json').read_text())
for f in manifest['frames']:f['file']=str((BASE/f['file']).resolve())
(OUT/'manifest.json').write_text(json.dumps(manifest,indent=2));shutil.copytree(BASE/'rgb',OUT/'rgb',dirs_exist_ok=True)
report=json.loads((BASE/'report.json').read_text());report['raw']=report['mesh'];report['mesh']=F['mesh_stats'](mesh)
report['hybrid']=dict(v3_obstacle_triangles=counts[0],v4_floor_triangles=counts[1],boundary=.04,
    floor_source=str(FLOOR),obstacle_source=str(BASE),limitation=__doc__)
report['validation']=F['validate'](OUT,manifest['frames'],mesh)
(OUT/'report.json').write_text(json.dumps(report,indent=2));print(report['hybrid'],flush=True)
