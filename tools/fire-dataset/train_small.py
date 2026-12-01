"""Small conditional next-state experiment; held-out ignition, same geometry."""
import json
import random
import time
from pathlib import Path
import numpy as np
import torch
from torch import nn
from dataset import FlamePairs

ROOT=Path('D:/interiorgs_data/fire-learning/pilot-v1/dataset')
OUT=Path('D:/interiorgs_data/fire-learning/pilot-v1/small-model-v2')

class Model(nn.Module):
    def __init__(self):
        super().__init__()
        self.net=nn.Sequential(nn.Conv3d(15,12,3,padding=1),nn.SiLU(),
            nn.Conv3d(12,12,3,padding=1),nn.SiLU(),nn.Conv3d(12,12,3,padding=1),nn.SiLU(),
            nn.Conv3d(12,3,1))
        nn.init.zeros_(self.net[-1].weight);nn.init.zeros_(self.net[-1].bias)
    def forward(self,s,c,p):
        controls=p[:,:,None,None,None].expand(-1,-1,*s.shape[2:])
        d=self.net(torch.cat([s,c,controls],1))*p[:,4,None,None,None,None]
        # Only the gas proxy exists off the initial solid shell.
        return s+torch.cat([d[:,:1],d[:,1:]*c[:,:1]],1)

def masks(s,y,c):
    gas=((s[:,:1].abs()>.02)|(y[:,:1].abs()>.02)).float()
    return torch.cat([gas,c[:,:1],c[:,:1]],1)

def loss(pred,s,y,c):
    m=masks(s,y,c)
    e=(pred-y).square()
    bg=1-m[:,:1]
    return ((e*m).sum((0,2,3,4))/m.sum((0,2,3,4)).clamp_min(1)).mean()+3*(e[:,:1]*bg).sum()/bg.sum().clamp_min(1)

def cache(split):
    path=OUT.parent/'small-model-v1'/f'{split}.npz'
    if not path.exists():
        ds=FlamePairs(ROOT,split,patch_size=32)
        arrays={k:[] for k in ['state','target','condition','controls']}
        for i in range(len(ds)):
            a=ds[i]
            for k in arrays:arrays[k].append(a[k])
            if i%60==0:print('cache',split,i,flush=True)
        np.savez(path,**{k:np.stack(v) for k,v in arrays.items()})
    with np.load(path) as z:
        return torch.utils.data.TensorDataset(*[torch.from_numpy(z[k]) for k in ['state','target','condition','controls']])

@torch.no_grad()
def evaluate(model,loader):
    sums=np.zeros((2,3));counts=np.zeros(3);all_sums=np.zeros((2,3));voxels=0
    for s,y,c,p in loader:
        s,y,c,p=[v.cuda() for v in (s,y,c,p)]
        pred=model(s,c,p);m=masks(s,y,c)
        assert torch.isfinite(pred).all()
        counts+=m.sum((0,2,3,4)).cpu().numpy()
        voxels+=s.shape[0]*np.prod(s.shape[2:])
        for j,v in enumerate([pred,s]):
            e=(v-y).abs()
            sums[j]+=(e*m).sum((0,2,3,4)).cpu().numpy()
            all_sums[j]+=e.sum((0,2,3,4)).cpu().numpy()
    return dict(active_mae=(sums/np.maximum(counts,1)).tolist(),all_voxel_mae=(all_sums/voxels).tolist(),
                order=['model','persistence'],channels=['encoded_fuel','wood_div_1.2','occupancy'])

def main():
    OUT.mkdir(parents=True,exist_ok=True)
    if (OUT/'results.json').exists():raise FileExistsError('Completed experiment exists')
    random.seed(42);np.random.seed(42);torch.manual_seed(42);torch.cuda.manual_seed_all(42)
    torch.set_num_threads(4)
    train=cache('train');val=cache('validation_same_scene')
    loader=torch.utils.data.DataLoader(train,batch_size=8,shuffle=True)
    vl=torch.utils.data.DataLoader(val,batch_size=8)
    model=Model().cuda();opt=torch.optim.Adam(model.parameters(),lr=.001)
    config=dict(seed=42,epochs=12,patch_size=32,batch_size=8,lr=.001,
        parameters=sum(p.numel() for p in model.parameters()),device=torch.cuda.get_device_name(),
        train_pairs=len(train),validation_pairs=len(val),selection='fixed 12 epochs, no validation-based model selection',
        loss='active per-channel MSE + 3 * separately averaged gas-background MSE',
        limitations=['validation used diagnostically to revise v1 loss; not an untouched test set','one geometry','single-step teacher forcing','one deterministic input-selected patch per pair',
                    'velocity omitted; state not Markov-complete','metrics are in encoded space'])
    (OUT/'config.json').write_text(json.dumps(config,indent=2))
    print('CONFIG',config,flush=True)
    start=time.perf_counter();history=[]
    for epoch in range(12):
        model.train();total=0
        for s,y,c,p in loader:
            s,y,c,p=[v.cuda() for v in (s,y,c,p)]
            opt.zero_grad(set_to_none=True);pred=model(s,c,p);l=loss(pred,s,y,c)
            assert torch.isfinite(l)
            l.backward();torch.nn.utils.clip_grad_norm_(model.parameters(),1.);opt.step()
            total+=l.item()*len(s)
        row=dict(epoch=epoch+1,train_loss=total/len(train));history.append(row)
        print(row,flush=True)
    model.eval();metrics=evaluate(model,vl)
    torch.save(dict(model=model.state_dict(),config=config),OUT/'model.pt')
    # Verify independently loaded checkpoint produces the same outputs.
    reloaded=Model().cuda();reloaded.load_state_dict(torch.load(OUT/'model.pt',weights_only=False)['model']);reloaded.eval()
    s,y,c,p=[v.cuda() for v in next(iter(vl))]
    with torch.no_grad():
        pred=model(s,c,p);torch.testing.assert_close(pred,reloaded(s,c,p))
        np.savez_compressed(OUT/'validation_examples.npz',state=s.cpu().numpy(),target=y.cpu().numpy(),prediction=pred.cpu().numpy())
    result=dict(config=config,history=history,validation=metrics,training_seconds=time.perf_counter()-start,
                peak_cuda_memory_bytes=torch.cuda.max_memory_allocated(),checkpoint_reload_pass=True)
    (OUT/'results.json').write_text(json.dumps(result,indent=2))
    print(json.dumps(result,indent=2),flush=True)

if __name__=='__main__':main()
