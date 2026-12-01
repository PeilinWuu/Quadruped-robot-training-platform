"""Supplement failing floor regions; evaluation probes are now development data."""
import json
from pathlib import Path
import numpy as np

root=Path('tmp/gs-mesh-validation/office_01-v3');root.mkdir(exist_ok=True)
data=np.load('tmp/gs-mesh-validation/office_01-v2/coverage-preserve/collision-audit/ground_raw.npz')
points=data['points'][data['status']!='supported']
bins=np.floor(points/.75).astype(int);unique,inverse,counts=np.unique(bins,axis=0,return_inverse=True,return_counts=True)
cameras=[]
for index in np.argsort(-counts):
    if counts[index]<8:continue
    x,z=np.median(points[inverse==index],axis=0)
    for dx,dz,height in [(0,0,1.15),(.3,.25,.5)]:
        cameras.append(dict(position=[float(x+dx),height,float(z+dz)],target=[float(x+.015),0,float(z)],split='fusion',name=f'gap_{index}_{height}'))
(root/'targeted-cameras.json').write_text(json.dumps(cameras,indent=2),encoding='utf-8')
print('Prepared',len(cameras),'views; fixed old probes are now used for development, not independent validation.')
