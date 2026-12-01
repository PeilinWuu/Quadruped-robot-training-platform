"""Freeze new validation poses before inspecting candidate results."""
import json
from pathlib import Path
import numpy as np

rng=np.random.default_rng(20260915)
data=np.load('tmp/gs-mesh-validation/office_01-v2/coverage-preserve/collision-audit/ground_raw.npz')
indices=rng.choice(len(data['points']),16,replace=False);cameras=[]
for i,(x,z) in enumerate(data['points'][indices]+rng.uniform(-.02,.02,(16,2))):
    if i%2==0:
        position=[float(x),1.25,float(z)];target=[float(x+.015),0,float(z)]
    else:
        theta=rng.uniform(-np.pi,np.pi)
        position=[float(x),1.1,float(z)];target=[float(x+np.cos(theta)),.6,float(z+np.sin(theta))]
    cameras.append(dict(name=f'fresh_{i:02}',position=position,target=target,split='validation'))
Path('tmp/gs-mesh-validation/office_01-v3/fresh-cameras.json').write_text(json.dumps(cameras,indent=2),encoding='utf-8')
print('Frozen 16 held-out poses; seed 20260915. All results, including near-surface/inconclusive views, must be reported.')
