"""Independent native-chair visual optimization; original experiment is immutable."""
import argparse
from argparse import Namespace
import importlib.util
import hashlib
import json
import sys
import time
from pathlib import Path
import numpy as np
from native_chair_study import ROOT as BASE, UPSTREAM, SCENE, native

ROOT = BASE.parent/'native-chair-optimized-20260923'

def write(path, obj):
    path.write_text(json.dumps(obj, indent=2, ensure_ascii=False), encoding='utf-8')

def simulate(beta, steps=300, save=True):
    sys.path.insert(0,str(UPSTREAM))
    ROOT.mkdir(exist_ok=True)
    spec=importlib.util.spec_from_file_location('chair_solver',BASE/'solver_lazy_vtk.py')
    mod=importlib.util.module_from_spec(spec);sys.modules[spec.name]=mod;spec.loader.exec_module(mod)
    out=ROOT/f'beta-{beta:g}';out.mkdir(exist_ok=True)
    a=Namespace(fire_sim_root=str(out),save_npz=False,save_vti=False,dual_smoke=False,epilon_decay=1.)
    solver=mod.FireSolver(a,128,128,128,'chair-study',k=.5,burn_rate=.045,beta=beta,
                         alpha=35,epsilon=5,sim_frames=steps,load_path=str(BASE/'occupancy.npy'),nu=.1)
    solver.sim_wood=True;solver.set_max_iter(30);solver.reset()
    geo=np.load(BASE/'geometry.npz');occ0=np.load(BASE/'occupancy.npy');nodes=geo['nodes']
    solver.wood_temperature_pair.cur.from_numpy(geo['ignition']*1.2)
    solver.wood_temperature_pair.nxt.from_numpy(geo['ignition']*1.2)
    first=np.full(len(nodes),-1.);first[geo['seed']]=0
    rows=[];previous=occ0;start=time.perf_counter()
    for frame in range(steps+1):
        if frame:solver.step()
        if frame%2:continue
        occ=solver.occupancy.to_numpy();wood=solver.wood_temperature_pair.cur.to_numpy()
        fuel=solver.coef_pair.cur.to_numpy()
        assert all(np.isfinite(x).all() for x in (occ,wood,fuel))
        assert (occ<=previous+1e-6).all() and (occ>=0).all()
        assert (occ[occ0==0]==0).all()
        previous=occ
        burning=(wood[tuple(nodes.T)]>=1)&(occ[tuple(nodes.T)]>0)
        first[(first<0)&burning]=frame*.04
        if save:np.savez_compressed(out/f'{frame:04d}.npz',fuel=fuel,wood=wood,occupancy=occ)
        rows.append(dict(frame=frame,time=frame*.04,burning=int(burning.sum()),
            burningLower=int((burning&geo['lower']).sum()),everIgnited=int((first>=0).sum()),
            fuelSum=float(fuel.sum(dtype=np.float64)),remainingOccupancy=float(occ.sum(dtype=np.float64))))
        if frame%60==0:print(rows[-1],flush=True)
    assert not ((first>=0)&~geo['reachable']).any()
    if beta==0:assert (first[~geo['seed']]<0).all()
    np.save(out/'first_ignition.npy',first)
    write(out/'metrics.json',dict(beta=beta,k=.5,alpha=35,burn_rate=.045,steps=steps,dt=.04,
        savedStride=2,rows=rows,seconds=time.perf_counter()-start,
        firstLower=float(first[geo['lower']&(first>=0)].min()) if (geo['lower']&(first>=0)).any() else None,
        allIgnited=float(first.max()) if (first>=0).all() else None,
        limits='Normalized visual parameter hypotheses; ignition latch retained; no measured gas-solid heat feedback.'))

def setup_renderer():
    sys.path.insert(0,str(UPSTREAM))
    import torch
    from plyfile import PlyData
    from scene.gaussian_model import GaussianModel
    from scene.cameras import Camera
    from simulation.color_mapping import TemperatureToRGB
    from simulation.fuel_temperature import FuelToTemperatureLUT
    from gaussian_renderer import renderer_with_fire as rf
    # Isolate modified renderer; never alter the official reproduction.
    source=(UPSTREAM/'gaussian_renderer/renderer_with_fire.py').read_text()
    old='num_samples_coarse, t_vals_coarse_jittered, query_tensor) + 1e-6'
    assert old in source
    source=source.replace(old,'num_samples_coarse, t_vals_coarse_jittered, query_tensor, is_norm_samples=True, args=args) + 1e-6')
    # Composite linear radiance, and encode only after combining with linear GS.
    old='rendered_image = fire_image + rendered_image * transmittance.permute(2, 0, 1) * args.darkness'
    assert old in source
    source=source.replace(old,'rendered_image = fire_image + srgb_decode(rendered_image) * transmittance.permute(2, 0, 1) * args.darkness')
    # Surface lighting also remains linear; final mapping occurs in this driver.
    path=ROOT/'renderer_isolated.py';path.write_text(source,encoding='utf-8')
    spec=importlib.util.spec_from_file_location('chair_renderer',path)
    mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)
    from chair_volume import integrate, srgb_decode, LinearColor
    mod.render_image_fire_smoke=integrate;mod.srgb_decode=srgb_decode
    props=PlyData.read(str(SCENE/'3dgs_explicit.ply'),mmap=True)['vertex'].data.dtype.names
    degree=int(np.sqrt(sum(x.startswith('f_rest_') for x in props)/3+1)-1)
    model=GaussianModel(degree);model.load_ply(str(SCENE/'3dgs_explicit.ply'))
    return torch,model,Camera,mod,LinearColor(T_max=12000,device='cuda'),FuelToTemperatureLUT(device='cuda')

def render(case='beta-48', frames=None, strength=.006, tag='renders', width=480, height=360, original=False):
    ROOT.mkdir(exist_ok=True)
    torch,model,Camera,mod,converter,lut=setup_renderer()
    from PIL import Image
    from chair_volume import display_encode
    meta=json.loads((BASE/'geometry.json').read_text());g=np.load(BASE/'geometry.npz')
    position=native(np.array([3.75,1.05,4.75]));target=native(np.array([2.48,.48,3.8]))
    f=target-position;f/=np.linalg.norm(f);right=np.cross(f,[0,0,1]);right/=np.linalg.norm(right)
    down=np.cross(f,right);rot=np.stack((right,down,f));trans=-rot@position
    fovy=np.deg2rad(48);fovx=2*np.arctan(np.tan(fovy/2)*width/height)
    camera=Camera(0,rot.T.astype(np.float32),trans.astype(np.float32),fovx,fovy,
        torch.zeros((3,height,width)),None,'','chair',0,data_device='cpu',preload_img=False)
    args=Namespace(dual_smoke=False,near=.1,far=5.,num_samples_coarse=128,num_samples_fine=1024,
        sampling_smooth_factor=.7,sampling_chunk_size=64,spec_intensity=2e-12,strength=strength,
        smoke_strength=.08,sigma_a=1.,render_smoke=True,darkness=1.,ks=.5,bounding_box=meta['bounding_box'])
    pipe=Namespace(compute_cov3D_python=False,convert_SHs_python=False,debug=False)
    gr=torch.from_numpy(g['gaussian_rows']).cuda();ij=g['gaussian_voxels'];out=ROOT/tag;out.mkdir(exist_ok=True)
    cache=BASE/'native' if original else ROOT/case
    frames=frames if frames is not None else range(0,301,2)
    manifest=dict(case=str(cache),frames=list(frames),settings=vars(args),resolution=[width,height],
        sourceHashes={str(p):hashlib.sha256(p.read_bytes()).hexdigest() for p in [Path(__file__),Path(__file__).with_name('chair_volume.py'),ROOT/'renderer_isolated.py']})
    manifest_path=out/'manifest.json'
    if manifest_path.exists():
        assert json.loads(manifest_path.read_text())==manifest,'Use a new render tag after changing settings/code'
    else:write(manifest_path,manifest)
    rows=[]
    with torch.no_grad():
        for frame in frames:
            path=out/f'{frame:04d}.png'
            if path.exists():continue
            state=np.load(cache/f'{frame:04d}.npz');values=torch.from_numpy(state['occupancy'][tuple(ij.T)]).cuda()
            keep=torch.ones(len(model.get_xyz),dtype=torch.bool,device='cuda');keep[gr]=values>=.7
            carbon=torch.zeros((len(keep),3),device='cuda');carbon[gr]=values[:,None]
            model.update_per_frame(keep,.7,carbon)
            query=torch.from_numpy(state['fuel'].copy()).cuda().permute(2,1,0)[None,None]
            torch.manual_seed(20260923+frame)
            t=time.perf_counter()
            result=mod.render_fire(camera,model,pipe,torch.zeros(3,device='cuda'),query_tensor=query,
                temp2rgb_converter=converter,args=args,scale_ratio=.12,add_sepc_light=True,fuel2temp=lut)
            linear=result['render'];assert torch.isfinite(linear).all()
            rgb=display_encode(linear).mul(255).round().byte().permute(1,2,0).cpu().numpy()
            Image.fromarray(rgb).save(path)
            rows.append(dict(frame=frame,seconds=time.perf_counter()-t,peakLinear=float(linear.max()),
                             clippedPixelFraction=float(np.all(rgb>=250,axis=2).mean())))
            print(tag,rows[-1],flush=True)
    write(ROOT/f'{tag}.json',dict(rows=rows,settings=vars(args),resolution=[width,height],case=case,
        limitations='Art-directed radiance and normalized solver; fuel proxy for smoke, GS depth is approximate.'))

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('stage',choices=['simulate','render']);p.add_argument('--beta',type=float,default=48)
    p.add_argument('--steps',type=int,default=300);p.add_argument('--no-save',action='store_true')
    p.add_argument('--frames',type=int,nargs='+');p.add_argument('--strength',type=float,default=.006)
    p.add_argument('--tag',default='renders');p.add_argument('--small',action='store_true');p.add_argument('--original',action='store_true')
    a=p.parse_args()
    if a.stage=='simulate':simulate(a.beta,a.steps,not a.no_save)
    else:render(f'beta-{a.beta:g}',a.frames,a.strength,a.tag,320 if a.small else 480,240 if a.small else 360,a.original)
