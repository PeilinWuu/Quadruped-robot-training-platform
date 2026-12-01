"""CPU loader: inputs are observable conditions; no target-based crop selection."""
import json
from pathlib import Path
import numpy as np
from torch.utils.data import Dataset

CHANNELS = ('fuel', 'wood', 'occupancy')

def encode(x):
    y=x.copy()
    y[0]=np.arcsinh(10*x[0])/np.arcsinh(10.)
    y[1]=x[1]/1.2
    return y

def decode(y):
    x=y.copy()
    x[0]=np.sinh(y[0]*np.arcsinh(10.))/10
    x[1]=y[1]*1.2
    return x

class FlamePairs(Dataset):
    def __init__(self, root, split='train', patch_size=64):
        self.root=Path(root)
        self.rows=[json.loads(s) for s in (self.root/'pairs.jsonl').read_text().splitlines()]
        self.rows=[r for r in self.rows if r['split']==split]
        self.patch_size=patch_size
        with np.load(self.root/'scene/condition.npz') as z:
            self.support=z['surface_support']
            self.condition=np.concatenate([self.support[None],z['unsigned_surface_distance'][None]/2.,
                z['gs_dc_rgb'].transpose(3,0,1,2),z['gs_color_valid'][None]],axis=0).astype(np.float32)

    def __len__(self):
        return len(self.rows)

    def __getitem__(self,i):
        row=self.rows[i]
        with np.load(self.root/row['input']) as z:
            x=np.stack([z[k] for k in CHANNELS])
        with np.load(self.root/row['target']) as z:
            y=np.stack([z[k] for k in CHANNELS])
        ignition=np.load(self.root/row['ignition'])
        n=self.patch_size
        if n is None:
            origin=np.zeros(3,dtype=int); sl=(slice(None),)*3
        else:
            if not 1<=n<=min(x.shape[1:]):raise ValueError('Invalid patch size')
            candidates=np.argwhere((x[0]>.01)|(self.support>0))
            center=candidates[(i*997)%len(candidates)]
            origin=np.clip(center-n//2,0,np.array(x.shape[1:])-n)
            sl=tuple(slice(int(v),int(v+n)) for v in origin)
        x=encode(x[(slice(None),)+sl]);y=encode(y[(slice(None),)+sl])
        p=row['parameters']
        controls=np.array([p['beta']/200,p['k'],p['alpha']/50,p['burn_rate'],row['dt_model']],np.float32)
        return dict(state=x.copy(),target=y.copy(),delta=(y-x).copy(),
            condition=np.concatenate([self.condition[(slice(None),)+sl],ignition[sl][None]],axis=0).copy(),
            controls=controls,origin_xyz=origin.astype(np.int64),sequence=row['sequence'])

if __name__=='__main__':
    import argparse
    import torch
    p=argparse.ArgumentParser();p.add_argument('root');a=p.parse_args()
    d=FlamePairs(a.root)
    batch=next(iter(torch.utils.data.DataLoader(d,batch_size=2,num_workers=0)))
    assert torch.isfinite(batch['state']).all() and torch.isfinite(batch['target']).all()
    assert torch.allclose(batch['state']+batch['delta'],batch['target'],atol=1e-6)
    probe=np.array([[-.02,0,.5,1.2],[0,.4,1,1.2],[0,.2,.8,1]],np.float32)
    np.testing.assert_allclose(decode(encode(probe)),probe,atol=1e-6)
    print('PASS: two-sample DataLoader, finite tensors, delta identity, signed normalization round trip')
    print({k:list(v.shape) for k,v in batch.items() if torch.is_tensor(v)})
