"""Pack unchanged V5 triangles with a median-split BVH for the application."""
import hashlib
import json
from pathlib import Path
import struct
import numpy as np
import open3d as o3d

source = Path('data/gs-mesh/office_01-v5/floor/room_mesh.ply')
out = Path('public/mesh-collision/office_01-v5')
out.mkdir(parents=True, exist_ok=True)
mesh = o3d.io.read_triangle_mesh(str(source))
vertices = np.asarray(mesh.vertices).astype('<f4')
faces = np.asarray(mesh.triangles).astype('<u4')
tri = vertices[faces]
lo, hi = tri.min(axis=1), tri.max(axis=1)
centres = (lo + hi) * .5
order = np.arange(len(faces), dtype='<u4')
nodes = []
def build(start, stop):
    ids = order[start:stop]
    lower, upper = lo[ids].min(axis=0), hi[ids].max(axis=0)
    index = len(nodes)
    nodes.append(None)
    if stop-start <= 32:
        left = right = 0
        count = stop-start
    else:
        axis = np.ptp(centres[ids], axis=0).argmax()
        mid = (stop-start)//2
        order[start:stop] = ids[np.argpartition(centres[ids, axis], mid)]
        left, right = build(start, start+mid), build(start+mid, stop)
        count = 0
    nodes[index] = struct.pack('<6f4I', *lower, *upper, left, right, start, count)
    return index
build(0, len(faces))
data = struct.pack('<4I', 0x3543564D, len(vertices), len(faces), len(nodes))
data += vertices.tobytes() + faces[order].tobytes() + b''.join(nodes)
(out/'collider.bin').write_bytes(data)
meta = dict(schema='gs-mesh-collider-v1', version='V5 floor', scene='office_01',
    sourceSha256=hashlib.sha256(source.read_bytes()).hexdigest(),
    sha256=hashlib.sha256(data).hexdigest(), bytes=len(data),
    vertices=len(vertices), triangles=len(faces), nodes=len(nodes),
    coordinates='scene-local Y-up metres; unchanged mesh triangles')
(out/'metadata.json').write_text(json.dumps(meta, indent=2)+'\n', encoding='utf-8')
print(json.dumps(meta))
