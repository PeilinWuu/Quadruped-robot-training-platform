"""Prepare reproducible coverage cameras, distinct from saved validation poses."""
import json
from pathlib import Path

root = Path('tmp/gs-mesh-validation/office_01-v2')
root.mkdir(parents=True, exist_ok=True)
cameras = []
# Uniform extra views cover floor and furniture from above and from opposite sides.
# Some poses can lie inside furniture: fusion's near-surface rejection remains active.
for x in [.25, 2.25, 4.25, 6.25, 8.25]:
    for z in [-1.25, .75, 2.75, 4.75, 6.25]:
        cameras.append(dict(name=f'down_{x}_{z}', position=[x, 1.45, z], target=[x+.01, 0, z], split='fusion'))
        for dx, dz in [(1,0),(-1,0),(0,1),(0,-1)]:
            cameras.append(dict(position=[x,.65,z], target=[x+dx,.25,z+dz], split='fusion'))
(root/'cameras.json').write_text(json.dumps(cameras, indent=2), encoding='utf-8')
print(f'Prepared {len(cameras)} fusion views in {root}')
