"""Synchronous velocity-inclusive teacher data and controlled input ablation."""
import argparse
import importlib.util
import json
import subprocess
import sys
from pathlib import Path
from argparse import Namespace
import numpy as np
from build_pilot import BASE, UP, sha, write

ROOT=Path('D:/interiorgs_data/fire-learning/velocity-pilot-v1')
OLD=Path('D:/interiorgs_data/fire-learning/pilot-v1')
CASES=['seat_beta16','seat_beta48','backrest','lower']

def generate(case):
    dest=ROOT/'sequences'/case
    if dest.exists():raise FileExistsError(dest)
    dest.mkdir(parents=True)
    sys.path.insert(0,str(UP))
    spec=importlib.util.spec_from_file_location('velocity_solver',BASE/'solver_lazy_vtk.py')
    mod=importlib.util.module_from_spec(spec);sys.modules[spec.name]=mod;spec.loader.exec_module(mod)
    ignition=np.load(OLD/'dataset/sequences'/case/'ignition.npy')
    support=np.load(BASE/'occupancy.npy');beta=16 if case=='seat_beta16' else 48
    params=dict(beta=beta,k=.5,alpha=35,burn_rate=.045,epsilon=5,nu=.1,dt=.04,solver_dx=1,
        steps=300,stride=4,pressure_iterations=30,random_seed=None)
    a=Namespace(fire_sim_root=str(dest),save_npz=False,save_vti=False,dual_smoke=False,epilon_decay=1.)
    solver=mod.FireSolver(a,128,128,128,'chair-study',k=.5,burn_rate=.045,beta=beta,alpha=35,
        epsilon=5,sim_frames=300,load_path=str(BASE/'occupancy.npy'),nu=.1)
    solver.sim_wood=True;solver.set_max_iter(30);solver.reset()
    solver.wood_temperature_pair.cur.from_numpy(ignition*1.2)
    solver.wood_temperature_pair.nxt.from_numpy(ignition*1.2)
    np.save(dest/'ignition.npy',ignition);previous=support.copy();records=[]
    for step in range(301):
        if step:solver.step()
        if step%4==0:
            fields=dict(fuel=solver.coef_pair.cur.to_numpy(),wood=solver.wood_temperature_pair.cur.to_numpy(),
                occupancy=solver.occupancy.to_numpy(),velocity=solver.velocities_pair.cur.to_numpy(),
                gas_temperature_proxy=solver.temperature_pair.cur.to_numpy())
            assert all(np.isfinite(v).all() for v in fields.values())
            assert fields['velocity'].shape==(128,128,128,3)
            assert np.all(fields['occupancy']<=previous+1e-6) and fields['occupancy'].min()>=0
            assert np.all(fields['occupancy'][support==0]==0)
            previous=fields['occupancy'];p=dest/f'{step:04d}.npz';np.savez_compressed(p,**fields)
            records.append(dict(step=step,time_model=step*.04,sha256=sha(p)))
        if step%60==0:print(case,step,flush=True)
    write(dest/'manifest.json',dict(parameters=params,frames=records,solver_sha256=sha(BASE/'solver_lazy_vtk.py'),
        ignition_sha256=sha(dest/'ignition.npy'),axes='XYZ; velocity components XYZ',
        units='velocity: lattice/model time; temperatures: normalized proxies; time: not physical seconds',
        all_fields_saved_after_same_solver_step=True))

def prepare():
    from dataset import encode
    out=ROOT/'patches';out.mkdir(exist_ok=True)
    with np.load(OLD/'dataset/scene/condition.npz') as z:
        cond=np.concatenate([z['surface_support'][None],z['unsigned_surface_distance'][None]/2,
            z['gs_dc_rgb'].transpose(3,0,1,2),z['gs_color_valid'][None]],0).astype(np.float32)
    def read(path):
        with np.load(path) as z:
            scalar=encode(np.stack([z[k] for k in ['fuel','wood','occupancy']]))
            return np.concatenate([scalar,z['velocity'].transpose(3,0,1,2)/32.],0)
    for case in CASES:
        dest=out/f'{case}.npz'
        if dest.exists():continue
        seq=ROOT/'sequences'/case;ign=np.load(seq/'ignition.npy')
        # Fixed crop from ignition only; same position for every frame allows rollout.
        origin=np.clip(np.rint(np.argwhere(ign).mean(0)).astype(int)-16,0,96)
        sl=tuple(slice(int(i),int(i+32)) for i in origin)
        states=[]
        for step in range(0,301,4):states.append(read(seq/f'{step:04d}.npz')[(slice(None),)+sl])
        condition=np.concatenate([cond[(slice(None),)+sl],ign[sl][None]],0)
        controls=np.array([(16 if case=='seat_beta16' else 48)/200,.5,35/50,.045,.16],np.float32)
        np.savez(dest,states=np.stack(states),condition=condition,controls=controls,origin=origin)
        print('prepared',case,flush=True)

def train():
    import torch
    from torch import nn
    torch.set_num_threads(4)
    class Model(nn.Module):
        def __init__(self,use_velocity):
            super().__init__();self.use_velocity=use_velocity
            self.net=nn.Sequential(nn.Conv3d(18,12,3,padding=1),nn.SiLU(),nn.Conv3d(12,12,3,padding=1),
                nn.SiLU(),nn.Conv3d(12,12,3,padding=1),nn.SiLU(),nn.Conv3d(12,6,1))
            nn.init.zeros_(self.net[-1].weight);nn.init.zeros_(self.net[-1].bias)
        def forward(self,s,c,p):
            inp=s.clone()
            if not self.use_velocity:inp[:,3:]=0
            d=self.net(torch.cat([inp,c,p[:,:,None,None,None].expand(-1,-1,*s.shape[2:])],1))*.16
            return s+torch.cat([d[:,:1],d[:,1:3]*c[:,:1],d[:,3:]],1)
    def mask(s,y,c):
        gas=((s[:,:1].abs()>.02)|(y[:,:1].abs()>.02)).float()
        return torch.cat([gas,c[:,:1],c[:,:1]],1)
    def loss(pred,s,y,c):
        m=mask(s,y,c);e=(pred[:,:3]-y[:,:3]).square();bg=1-m[:,:1]
        return ((e*m).sum((0,2,3,4))/m.sum((0,2,3,4)).clamp_min(1)).mean()+3*(e[:,:1]*bg).sum()/bg.sum().clamp_min(1)+.1*(pred[:,3:]-y[:,3:]).square().mean()
    data={}
    for case in CASES:
        with np.load(ROOT/'patches'/f'{case}.npz') as z:data[case]={k:torch.from_numpy(z[k].copy()).float() for k in ['states','condition','controls']}
    ss=[];yy=[];cc=[];pp=[]
    for case in CASES[:3]:
        d=data[case];ss.append(d['states'][:-1]);yy.append(d['states'][1:]);cc.append(d['condition'][None].expand(75,-1,-1,-1,-1));pp.append(d['controls'][None].expand(75,-1))
    ds=torch.utils.data.TensorDataset(*[torch.cat(a) for a in [ss,yy,cc,pp]])
    v=data['lower'];vs=v['states'].cuda();vc=v['condition'][None].cuda();vp=v['controls'][None].cuda()
    @torch.no_grad()
    def metric(pred,s,y):
        m=mask(s,y,vc.expand(len(s),-1,-1,-1,-1));e=(pred[:,:3]-y[:,:3]).abs()
        return dict(active_mae=((e*m).sum((0,2,3,4))/m.sum((0,2,3,4)).clamp_min(1)).tolist(),
            all_mae=e.mean((0,2,3,4)).tolist(),velocity_mae_lattice=(pred[:,3:]-y[:,3:]).abs().mean().item()*32,
            background_fuel_mae=(e[:,:1]*(1-m[:,:1])).sum().item()/max((1-m[:,:1]).sum().item(),1))
    results={};out=ROOT/'experiment';out.mkdir(exist_ok=True)
    for use in [False,True]:
        name='velocity' if use else 'masked_velocity';torch.manual_seed(42);torch.cuda.manual_seed_all(42)
        model=Model(use).cuda();opt=torch.optim.Adam(model.parameters(),lr=.001)
        loader=torch.utils.data.DataLoader(ds,batch_size=8,shuffle=True);history=[]
        for epoch in range(12):
            total=0
            for s,y,c,p in loader:
                s,y,c,p=[a.cuda() for a in [s,y,c,p]];opt.zero_grad(set_to_none=True)
                l=loss(model(s,c,p),s,y,c);assert torch.isfinite(l);l.backward()
                torch.nn.utils.clip_grad_norm_(model.parameters(),1.);opt.step();total+=l.item()*len(s)
            history.append(total/len(ds));print(name,epoch+1,history[-1],flush=True)
        model.eval()
        with torch.no_grad():
            pred=torch.cat([model(vs[i:i+5],vc.expand(min(5,75-i),-1,-1,-1,-1),vp.expand(min(5,75-i),-1)) for i in range(0,75,5)])
            assert torch.isfinite(pred).all()
            roll=[]
            # Multiple initial states, no teacher state injected after initialization.
            for start in [0,20,40,60]:
                state=vs[start:start+1].clone();initial=state.clone()
                for k in range(1,9):
                    state=model(state,vc,vp);assert torch.isfinite(state).all()
                    if k in [1,4,8]:roll.append(dict(start=start,horizon=k,model=metric(state,initial,vs[start+k:start+k+1]),persistence=metric(initial,initial,vs[start+k:start+k+1])))
            torch.save(dict(state_dict=model.state_dict(),use_velocity=use),out/f'{name}.pt')
            reload=Model(use).cuda();reload.load_state_dict(torch.load(out/f'{name}.pt',weights_only=False)['state_dict'])
            torch.testing.assert_close(model(vs[:1],vc,vp),reload(vs[:1],vc,vp))
            results[name]=dict(history=history,one_step=metric(pred,vs[:-1],vs[1:]),rollout=roll,
                parameters=sum(p.numel() for p in model.parameters()),checkpoint_reload=True)
    results['persistence']=metric(vs[:-1],vs[:-1],vs[1:])
    results['protocol']=dict(train_pairs=225,validation_pairs=75,epochs=12,seed=42,dt_model=.16,
        patch='fixed 32^3 centered on ignition, identical for both models; zero-padded boundaries',
        normalization='fuel asinh; wood/1.2; occupancy unchanged; velocity/32 fixed constant',
        ablation='Same six outputs and velocity loss; velocity input masked only in control. Residual velocity skip retained in both.',
        limitations=['one scene','development validation, not test','local rollout, not full scene','six fields not proven complete solver state',
        'no input from outside patch during rollout','no inference speed or render quality claim'])
    write(out/'results.json',results)
    print('RESULTS',json.dumps({k:v.get('one_step',v) for k,v in results.items() if k!='protocol' and k!='persistence'}),flush=True)

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('stage',choices=['generate','all','prepare','train']);p.add_argument('--case',choices=CASES);a=p.parse_args()
    ROOT.mkdir(parents=True,exist_ok=True)
    if a.stage=='generate':generate(a.case)
    elif a.stage=='prepare':prepare()
    elif a.stage=='train':train()
    else:
        for case in CASES:
            with (ROOT/f'{case}.log').open('w') as log:
                subprocess.run([sys.executable,__file__,'generate','--case',case],stdout=log,stderr=subprocess.STDOUT,check=True)
            print('generated',case,flush=True)
        prepare();train()
