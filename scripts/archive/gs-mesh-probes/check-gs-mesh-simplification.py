"""Sampled bidirectional distance and exact saved-route comparison, not a proof."""
import argparse,json
from pathlib import Path
import numpy as np
import open3d as o3d

p=argparse.ArgumentParser();p.add_argument('--candidate',default='final-light');args=p.parse_args()
root=Path('tmp/gs-mesh-validation/office_01-v3');rng=np.random.default_rng(20260915)
meshes=[o3d.io.read_triangle_mesh(str(root/name/'room_mesh.ply')) for name in ['final-dense',args.candidate]]
scenes=[]
for mesh in meshes:
    scene=o3d.t.geometry.RaycastingScene();scene.add_triangles(o3d.t.geometry.TriangleMesh.from_legacy(mesh));scenes.append(scene)
results=[]
for index,mesh in enumerate(meshes):
    v=np.asarray(mesh.vertices);f=np.asarray(mesh.triangles)
    labels,_,_=mesh.cluster_connected_triangles();_,first=np.unique(labels,return_index=True)
    points=np.concatenate([v[rng.choice(len(v),min(200000,len(v)),replace=False)],v[f[first]].mean(1)])
    distance=scenes[1-index].compute_distance(o3d.core.Tensor(points.astype(np.float32))).numpy()
    results.append(dict(direction=['dense_to_light','light_to_dense'][index],samples=len(points),
        sampling='200k random vertices plus one centroid per connected component',seed=20260915,
        p50=float(np.median(distance)),p95=float(np.percentile(distance,95)),p99=float(np.percentile(distance,99)),
        maximum=float(distance.max()),over_1cm=int((distance>.01).sum()),over_3cm=int((distance>.03).sum())))
a=json.loads((root/'final-dense/collision-audit/report.json').read_text());b=json.loads((root/args.candidate/'collision-audit/report.json').read_text())
changes=[]
for x,y in zip(a['routes'],b['routes']):
    assert x['id']==y['id']
    if x['status']!=y['status']:changes.append(dict(id=x['id'],dense=x['status'],light=y['status']))
report=dict(distances=results,route_status_changes=changes,
    limitation='Samples do not certify maximum Hausdorff distance or preservation of every thin obstacle. QEM can remove small components.')
(root/(args.candidate+'-simplification-check.json')).write_text(json.dumps(report,indent=2),encoding='utf-8')
print(json.dumps(report,indent=2),flush=True)
