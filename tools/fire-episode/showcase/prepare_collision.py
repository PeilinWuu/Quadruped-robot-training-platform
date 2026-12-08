"""Ordinary Python + trimesh: export actual static room triangles for Hython."""
import argparse
import hashlib
import json
from pathlib import Path
import trimesh

ROOT = Path(__file__).resolve().parents[3]

def main():
    p = argparse.ArgumentParser()
    p.add_argument('--output', type=Path, default=ROOT/'outputs/fire_demo_showcase')
    a = p.parse_args()
    a.output.mkdir(parents=True, exist_ok=True)
    source = ROOT/'outputs/home_flat_model_v04/Qiju80_Flat_v04.glb'
    mesh = trimesh.load(source, force='scene', process=False).to_geometry()
    mesh.export(a.output/'room-collision.obj')
    report = dict(source=str(source.relative_to(ROOT)), sourceSha256=hashlib.sha256(source.read_bytes()).hexdigest(),
                  triangles=len(mesh.faces), bounds=mesh.bounds.tolist(),
                  collisionSha256=hashlib.sha256((a.output/'room-collision.obj').read_bytes()).hexdigest())
    (a.output/'collision-manifest.json').write_text(json.dumps(report, indent=2), encoding='utf-8')
    print(json.dumps(report))

if __name__ == '__main__':
    main()
