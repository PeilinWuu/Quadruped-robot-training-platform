"""Isolated chair geometry -> released FieryGS solver -> native GS/volume render.

This is a normalized visual combustion experiment, not SI-calibrated heat transfer.
Never edits the existing scene, the Playground reproduction, or old study outputs.
"""
import argparse
from argparse import Namespace
import hashlib
import json
from pathlib import Path
import sys
import time
import numpy as np

ROOT = Path('D:/interiorgs_data/houdini-gs/scene-fire/native-chair-20260923')
BASE = ROOT.parent
UPSTREAM = Path('D:/fierygs_data/reproductions/playground-20260921/FieryGS')
SCENE = Path('D:/interiorgs_data/office_01')

def write(name, obj):
    (ROOT/name).write_text(json.dumps(obj, indent=2, ensure_ascii=False), encoding='utf-8')

def native(p):
    return np.stack((p[...,0], -p[...,2], p[...,1]), axis=-1)

def prepare():
    from scipy.spatial import cKDTree
    from scipy.ndimage import label, generate_binary_structure
    from plyfile import PlyData
    ROOT.mkdir(parents=True, exist_ok=True)
    s = np.load(BASE/'surfaces.npz'); o = np.load(BASE/'overlay.npz')
    tri = native(o['triangles'][s['owner'][o['patch']]==116])
    n = 128; extent = 2.; dx = extent/(n-1)
    center = (tri.min((0,1))+tri.max((0,1)))/2
    lo = center - extent/2; lo[2] = -.15
    hi = lo + extent
    # Dense barycentric sampling of supported triangles only. No hull, dilation,
    # nearest-neighbor bridging, or automatically completed legs.
    points=[]
    for t in tri:
        k=max(1,int(np.ceil(np.linalg.norm(t[[1,2,0]]-t,axis=1).max()/(dx*.3))))
        u,v=np.meshgrid(np.arange(k+1)/k,np.arange(k+1)/k)
        uv=np.stack((u[u+v<=1],v[u+v<=1]),axis=1)
        points.append(t[0]+uv[:,0,None]*(t[1]-t[0])+uv[:,1,None]*(t[2]-t[0]))
    points=np.concatenate(points)
    ij=np.rint((points-lo)/dx).astype(int)
    assert ((ij>=5)&(ij<n-5)).all()
    occ=np.zeros((n,n,n),np.float32);occ[tuple(ij.T)]=1
    nodes=np.argwhere(occ>0); centers=lo+nodes*dx
    seed=((np.linalg.norm(centers-native(np.array([2.43,.46,3.8])),axis=1)<.12)
          &(centers[:,2]>.38)&(centers[:,2]<.52))
    assert seed.any()
    ignite=np.zeros_like(occ);ignite[tuple(nodes[seed].T)]=1
    labels,ncomp=label(occ,generate_binary_structure(3,1))
    components=labels[tuple(nodes.T)]; reachable=np.isin(components,np.unique(components[seed]))
    lower=centers[:,2]<.32
    ply=PlyData.read(str(SCENE/'3dgs_explicit.ply'),mmap=True)['vertex'].data
    xyz=np.column_stack([ply[k] for k in ['x','y','z']])
    ids=np.load(SCENE/'semantic_bridge_all/gaussian_instance_ids.npy')
    chair=np.flatnonzero(ids==116)
    d,nearest=cKDTree(centers).query(xyz[chair])
    accepted=d<=.035
    np.save(ROOT/'occupancy.npy',occ)
    np.savez_compressed(ROOT/'geometry.npz',nodes=nodes,seed=seed,lower=lower,reachable=reachable,
                        ignition=ignite,gaussian_rows=chair[accepted],gaussian_voxels=nodes[nearest[accepted]])
    assert np.all(occ[tuple(nodes[nearest[accepted]].T)]==1)
    write('geometry.json',dict(instance=116,triangles=len(tri),dimensions=[n]*3,spacingM=dx,
        bounding_box={'min':lo.tolist(),'max':hi.tolist()},fuelVoxels=len(nodes),seedVoxels=int(seed.sum()),
        connectedComponents6=int(ncomp),reachableVoxels=int(reachable.sum()),lowerVoxels=int(lower.sum()),
        reachableLowerVoxels=int((lower&reachable).sum()),chairGaussians=len(chair),mappedGaussians=int(accepted.sum()),
        unmappedGaussians=int((~accepted).sum()),maxMappingDistanceM=float(d[accepted].max()),
        surfaceToNodeMaxM=float(np.linalg.norm(points-(lo+ij*dx),axis=1).max()),
        coordinateTransform='viewer (x,y,z) -> native (x,-z,y); grid nodes match renderer align_corners=True',
        construction='Rasterized original supported triangles; no volume filling or gap bridging',
        hashes={str(p):hashlib.sha256(p.read_bytes()).hexdigest() for p in [BASE/'surfaces.npz',BASE/'overlay.npz']},
        note='Surface shell is not measured solid thickness. Connectivity depends on voxel resolution.'))
    print((ROOT/'geometry.json').read_text(encoding='utf-8'),flush=True)

def simulate(control=False):
    sys.path.insert(0,str(UPSTREAM))
    # VTK is only used for optional VTI export. Its Windows DLL loader currently
    # stalls; keep the numerical solver unchanged and import VTK lazily in an
    # isolated source copy, never in the original Playground checkout.
    import importlib.util
    import difflib
    source=(UPSTREAM/'simulation/fire_main.py').read_text(encoding='utf-8')
    adapted=source.replace('import vtk\n','').replace('from vtk.util import numpy_support\n','')
    adapted=adapted.replace('    def save_vti(self, frame):\n','    def save_vti(self, frame):\n        import vtk\n        from vtk.util import numpy_support\n')
    solver_path=ROOT/'solver_lazy_vtk.py'
    solver_path.write_text(adapted,encoding='utf-8')
    (ROOT/'solver-import-only.patch').write_text(''.join(difflib.unified_diff(source.splitlines(True),adapted.splitlines(True),fromfile='upstream/fire_main.py',tofile='study/solver_lazy_vtk.py')),encoding='utf-8')
    spec=importlib.util.spec_from_file_location('chair_solver',solver_path)
    module=importlib.util.module_from_spec(spec);sys.modules[spec.name]=module;spec.loader.exec_module(module)
    FireSolver=module.FireSolver
    name='no-conduction' if control else 'native'
    out=ROOT/name;out.mkdir(exist_ok=True)
    a=Namespace(fire_sim_root=str(out),save_npz=False,save_vti=False,dual_smoke=False,epilon_decay=1.)
    solver=FireSolver(a,128,128,128,'chair-study',k=.3,burn_rate=.045,beta=0 if control else 200,
                      alpha=50,epsilon=5,sim_frames=240,load_path=str(ROOT/'occupancy.npy'),nu=.1)
    solver.sim_wood=True;solver.set_max_iter(30);solver.reset()
    geo=np.load(ROOT/'geometry.npz');occ0=np.load(ROOT/'occupancy.npy')
    initial=geo['ignition']*1.2
    solver.wood_temperature_pair.cur.from_numpy(initial)
    solver.wood_temperature_pair.nxt.from_numpy(initial)
    nodes=geo['nodes'];seed=geo['seed'];lower=geo['lower'];first=np.full(len(nodes),-1.)
    first[seed]=0;rows=[];start=time.perf_counter()
    for frame in range(241):
        if frame:solver.step()
        occ=solver.occupancy.to_numpy();wood=solver.wood_temperature_pair.cur.to_numpy()
        burning=(wood[tuple(nodes.T)]>=1)&(occ[tuple(nodes.T)]>0)
        first[(first<0)&burning]=frame*.04
        if frame%6==0:
            fuel=solver.coef_pair.cur.to_numpy()
            assert np.isfinite(fuel).all() and np.isfinite(wood).all()
            assert not np.any(occ>occ0+1e-6)
            np.savez_compressed(out/f'{frame:04d}.npz',fuel=fuel,occupancy=occ,wood=wood)
            rows.append(dict(frame=frame,time=frame*.04,burning=int(burning.sum()),
                burningOutsideSeed=int((burning&~seed).sum()),burningLower=int((burning&lower).sum()),
                everIgnited=int((first>=0).sum()),everLower=int(((first>=0)&lower).sum()),
                fuelSum=float(fuel.sum(dtype=np.float64)),remainingOccupancy=float(occ.sum(dtype=np.float64))))
            print(name,rows[-1],flush=True)
    assert not np.any((first>=0)&~geo['reachable']), 'Ignition crossed a disconnected component'
    if control:assert np.all(first[~seed]<0), 'Control ignited outside seed'
    np.save(out/'first_ignition.npy',first)
    write(name+'/metrics.json',dict(rows=rows,seconds=time.perf_counter()-start,
        initialHeatingOnly=True,externalHeatAfterInitialization=False,beta=0 if control else 200,
        upstreamSolver=str(UPSTREAM/'simulation/fire_main.py'),
        solverSha256=hashlib.sha256((UPSTREAM/'simulation/fire_main.py').read_bytes()).hexdigest(),
        limits='Native solver dx=1 normalized lattice, dt=.04; not SI-calibrated chair fire. Ignited solid temperature latches at 1.2; no gas-to-solid heat-flux feedback.'))

def render(control=False):
    sys.path.insert(0,str(UPSTREAM))
    import torch
    from PIL import Image
    from plyfile import PlyData
    from scene.gaussian_model import GaussianModel
    from scene.cameras import Camera
    from gaussian_renderer.renderer_with_fire import render_fire
    from simulation.color_mapping import TemperatureToRGB
    from simulation.fuel_temperature import FuelToTemperatureLUT
    meta=json.loads((ROOT/'geometry.json').read_text());g=np.load(ROOT/'geometry.npz')
    props=PlyData.read(str(SCENE/'3dgs_explicit.ply'),mmap=True)['vertex'].data.dtype.names
    degree=int(np.sqrt(sum(x.startswith('f_rest_') for x in props)/3+1)-1)
    model=GaussianModel(degree);model.load_ply(str(SCENE/'3dgs_explicit.ply'))
    width,height=480,360
    position=native(np.array([3.75,1.05,4.75]));target=native(np.array([2.48,.48,3.8]))
    f=target-position;f/=np.linalg.norm(f);right=np.cross(f,[0,0,1]);right/=np.linalg.norm(right)
    down=np.cross(f,right);rot=np.stack((right,down,f));trans=-rot@position
    fovy=np.deg2rad(48);fovx=2*np.arctan(np.tan(fovy/2)*width/height)
    camera=Camera(0,rot.T.astype(np.float32),trans.astype(np.float32),fovx,fovy,
        torch.zeros((3,height,width)),None,'','chair',0,data_device='cpu',preload_img=False)
    args=Namespace(dual_smoke=False,near=.1,far=5.,num_samples_coarse=128,num_samples_fine=2048,
        sampling_smooth_factor=.7,sampling_chunk_size=64,spec_intensity=1e-9,strength=.01,
        smoke_strength=.5,sigma_a=1.,render_smoke=True,darkness=1.,ks=.5,bounding_box=meta['bounding_box'])
    pipe=Namespace(compute_cov3D_python=False,convert_SHs_python=False,debug=False)
    converter=TemperatureToRGB(T_max=12000,device='cuda');lut=FuelToTemperatureLUT(device='cuda')
    gr=torch.from_numpy(g['gaussian_rows']).cuda();ij=g['gaussian_voxels']
    out=ROOT/('control-renders' if control else 'renders');out.mkdir(exist_ok=True);timing=[]
    with torch.no_grad():
        for frame in ([240] if control else range(0,241,6)):
            path=out/f'{frame//6:04d}.png'
            if path.exists():continue
            state=np.load(ROOT/('no-conduction' if control else 'native')/f'{frame:04d}.npz');values=torch.from_numpy(state['occupancy'][tuple(ij.T)]).cuda()
            keep=torch.ones(len(model.get_xyz),dtype=torch.bool,device='cuda');keep[gr]=values>=.7
            carbon=torch.zeros((len(keep),3),device='cuda');carbon[gr]=values[:,None]
            model.update_per_frame(keep,.7,carbon)
            query=torch.from_numpy(state['fuel'].copy()).cuda().permute(2,1,0)[None,None]
            t=time.perf_counter()
            result=render_fire(camera,model,pipe,torch.zeros(3,device='cuda'),query_tensor=query,
                temp2rgb_converter=converter,args=args,scale_ratio=.12,add_sepc_light=True,fuel2temp=lut)
            rgb=result['render'].clamp(0,1).mul(255).byte().permute(1,2,0).cpu().numpy()
            Image.fromarray(rgb).save(path);timing.append(time.perf_counter()-t)
            print('render',frame,round(timing[-1],2),flush=True)
    write('control-render.json' if control else 'render.json',dict(resolution=[width,height],frames=1 if control else 41,sourceStride=6,sourceDt=.04,
        seconds=timing,renderer=str(UPSTREAM/'gaussian_renderer/renderer_with_fire.py'),
        settings=vars(args),note='Same native integrator as Playground reproduction; 41 actual frames spanning 9.6 normalized solver seconds.'))

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('stage',choices=['prepare','simulate','control','render','render-control']);a=p.parse_args()
    {'prepare':prepare,'simulate':simulate,'control':lambda:simulate(True),'render':render,'render-control':lambda:render(True)}[a.stage]()
