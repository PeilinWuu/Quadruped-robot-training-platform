"""Build an unlabeled triangle BVH for simulated camera depth (not RGB perception)."""
import hashlib
import json
from pathlib import Path
import numpy as np
import trimesh

root = Path(__file__).resolve().parents[2]
source = root / 'outputs/home_flat_model_v04/Qiju80_Flat_v04.glb'
scene = trimesh.load(source, force='scene', process=False)
mesh = scene.to_geometry()
triangles = np.asarray(mesh.triangles, dtype='<f4')
lo, hi = triangles.min(axis=1), triangles.max(axis=1)
centers = (lo + hi) / 2
nodes, ordered = [], []

def build(ids):
    index = len(nodes)
    lower, upper = lo[ids].min(axis=0), hi[ids].max(axis=0)
    nodes.append([*lower, *upper, 0, 0, 0, 0])
    if len(ids) <= 16:
        nodes[index][8:] = [len(ordered), len(ids)]
        ordered.extend(ids)
    else:
        axis = np.argmax(upper - lower)
        ids = ids[np.argsort(centers[ids, axis], kind='stable')]
        mid = len(ids) // 2
        nodes[index][6:8] = [build(ids[:mid]), build(ids[mid:])]
    return index

build(np.arange(len(triangles)))
out = root / 'outputs/fire_app_demo'
out.mkdir(exist_ok=True, parents=True)
header = np.array([0x31525646, len(triangles), len(nodes), 1], dtype='<u4')
rows = np.zeros((len(nodes), 10), dtype='<f4')
for i, row in enumerate(nodes):
    rows[i, :6] = row[:6]
    rows.view('<u4')[i, 6:] = row[6:]
data = header.tobytes() + triangles[ordered].tobytes() + rows.tobytes()
(out / 'visual-geometry.bin').write_bytes(data)
meta = dict(schema='fire-visual-geometry-v1', sourceSha256=hashlib.sha256(source.read_bytes()).hexdigest(),
            sha256=hashlib.sha256(data).hexdigest(), triangles=len(triangles), nodes=len(nodes), bytes=len(data),
            scope='Unlabeled opaque static apartment triangle BVH. Runtime occluder added separately. No flame or smoke depth; not measured sensor depth.')
(out / 'visual-geometry.json').write_text(json.dumps(meta, indent=2), encoding='utf-8')
print(json.dumps(meta), flush=True)
