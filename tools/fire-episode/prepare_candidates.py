"""Bake geometric visibility priors from the same apartment mesh as navigation.

This is a known-map prior, not a fire detector or an observation of future frames.
Ray query reference: https://trimesh.org/ray.html
"""
import hashlib
import json
from pathlib import Path
import numpy as np
import trimesh

ROOT = Path(__file__).resolve().parents[2]
source = ROOT / 'outputs/home_flat_model_v04/Qiju80_Flat_v04.glb'
nav_path = ROOT / 'outputs/fire_episode_v1/navigation.json'
nav = json.loads(nav_path.read_text())
source_hash = hashlib.sha256(source.read_bytes()).hexdigest()
assert source_hash == nav['sourceSha256']
scene = trimesh.load(source, force='scene', process=False)
meshes, tags = [], []
for node in scene.graph.nodes_geometry:
    transform, key = scene.graph[node]
    mesh = scene.geometry[key].copy()
    mesh.apply_transform(transform)
    tag = 'tv' if node.startswith('F_appliance_tv') else 'stove' if node == 'F_appliance_hob' or node.startswith('STOVE_') else 'other'
    meshes.append(mesh)
    tags.extend([tag] * len(mesh.faces))
mesh = trimesh.util.concatenate(meshes)
tags = np.array(tags)
print('Loaded triangles', len(mesh.faces), flush=True)
# Semantic object surface samples, fixed in the known map, independent of fire state.
targets = {'tv': {'position': [4.25, 1, -4.43], 'samples': [[4.25, y, z] for y in [.85, 1.05, 1.25] for z in [-4.65, -4.43, -4.21]]},
           'stove': {'position': [9.11, .98, -6.8], 'samples': [[x, .98, z] for x in [8.98, 9.11, 9.24] for z in [-7.003, -6.8, -6.597]]}}
cells = []
for z in range(0, nav['height'], 5):
    for x in range(0, nav['width'], 5):
        index = z * nav['width'] + x
        p = [nav['lower'][0] + (x+.5)*nav['cell'], nav['lower'][1] + (z+.5)*nav['cell']]
        if not nav['blocked'][index] and any(np.linalg.norm(np.array(p)-np.array(t['position'])[ [0,2] ]) <= 3.5 for t in targets.values()):
            cells.append({'index': index, 'position': p, 'visible': {}})
for target, data in targets.items():
    origins = np.array([[c['position'][0], .5, c['position'][1]] for c in cells])
    for cell in cells:
        cell['visible'][target] = []
    for k, endpoint in enumerate(data['samples']):
        direction = np.array(endpoint)-origins
        clear = np.zeros(len(cells), dtype=bool)
        eligible = np.flatnonzero(np.linalg.norm(direction, axis=1) <= 3.8)
        for offset in range(0, len(eligible), 8):
            selected = eligible[offset:offset+8]
            locations, ray_ids, face_ids = mesh.ray.intersects_location(origins[selected], direction[selected], multiple_hits=False)
            clear[selected] = True
            for location, local_ray, face in zip(locations, ray_ids, face_ids):
                ray = selected[local_ray]
                # A first hit on the mapped target counts as target visibility.
                clear[ray] = tags[face] == target or np.linalg.norm(location-origins[ray]) >= np.linalg.norm(direction[ray])-.015
        print(target, 'sample', k+1, '/', len(data['samples']), flush=True)
        for cell, visible in zip(cells, clear):
            if visible:
                cell['visible'][target].append(k)
    print(target, 'cells with visible samples', sum(bool(c['visible'][target]) for c in cells), flush=True)
result = {'schema': 'fire-candidate-geometry-v1', 'sourceSha256': source_hash,
          'navigationSha256': hashlib.sha256(nav_path.read_bytes()).hexdigest(),
          'cameraHeight': .5, 'sampleSpacing': nav['cell']*5, 'targets': targets, 'cells': cells,
          'scope': 'Static mesh ray visibility prior; opaque geometry approximation, no smoke or hazard labels. Reobserve at arrival.'}
out = ROOT / 'outputs/fire_app_demo/candidate-geometry.json'
out.parent.mkdir(parents=True, exist_ok=True)
out.write_text(json.dumps(result, separators=(',', ':')), encoding='utf-8')
print(json.dumps({'cells': len(cells), 'bytes': out.stat().st_size, 'path': str(out)}), flush=True)
