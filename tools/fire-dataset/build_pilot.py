"""Build an auditable, single-scene FieryGS pilot without changing source assets."""
import argparse
import hashlib
import importlib.util
import json
import sys
from argparse import Namespace
from pathlib import Path
import numpy as np

BASE = Path('D:/interiorgs_data/houdini-gs/scene-fire/native-chair-20260923')
OPT = BASE.parent / 'native-chair-optimized-20260923'
UP = Path('D:/fierygs_data/reproductions/playground-20260921/FieryGS')
SCENE = Path('D:/interiorgs_data/office_01')
OUT = Path('D:/interiorgs_data/fire-learning/pilot-v1')

def write(p, obj):
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(obj, indent=2, ensure_ascii=False), encoding='utf-8')

def sha(p):
    h = hashlib.sha256()
    with p.open('rb') as f:
        for b in iter(lambda: f.read(8*1024*1024), b''):
            h.update(b)
    return h.hexdigest()

def generate(case):
    dest = OUT / 'generated_raw' / case
    if dest.exists():
        raise FileExistsError(f'Refusing to overwrite {dest}')
    dest.mkdir(parents=True)
    sys.path.insert(0, str(UP))
    spec = importlib.util.spec_from_file_location('pilot_solver', BASE/'solver_lazy_vtk.py')
    mod = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = mod
    spec.loader.exec_module(mod)
    occ = np.load(BASE/'occupancy.npy')
    geo = np.load(BASE/'geometry.npz')
    nodes = geo['nodes']
    # Distinct supported surface seeds; explicitly constructed conditions, not measured ignition.
    eligible = nodes[nodes[:,2] > np.quantile(nodes[:,2], .80)] if case == 'backrest' else nodes[nodes[:,2] < np.quantile(nodes[:,2], .20)]
    center = eligible[np.argmin(np.linalg.norm(eligible - eligible.mean(0), axis=1))]
    mask = ((np.indices(occ.shape).transpose(1,2,3,0)-center)**2).sum(-1) <= 6**2
    ignition = (mask & (occ > 0)).astype(np.float32)
    np.save(dest/'ignition.npy', ignition)
    a = Namespace(fire_sim_root=str(dest), save_npz=False, save_vti=False, dual_smoke=False, epilon_decay=1.)
    solver = mod.FireSolver(a,128,128,128,'chair-study',k=.5,burn_rate=.045,beta=48,
                           alpha=35,epsilon=5,sim_frames=120,load_path=str(BASE/'occupancy.npy'),nu=.1)
    solver.sim_wood = True
    solver.set_max_iter(30)
    solver.reset()
    solver.wood_temperature_pair.cur.from_numpy(ignition*1.2)
    solver.wood_temperature_pair.nxt.from_numpy(ignition*1.2)
    config = dict(beta=48,k=.5,alpha=35,burn_rate=.045,epsilon=5,nu=.1,pressure_iterations=30,
                  dt=.04,solver_dx=1.,steps=120,savedStride=4,seed_center_ijk=center.tolist(),
                  ignition_voxels=int(ignition.sum()),initial_solid_temperature=1.2,
                  solver_sha256=sha(BASE/'solver_lazy_vtk.py'),random_seed=None,
                  determinism='No explicit random seed; byte-identical GPU reproduction not claimed')
    write(dest/'parameters.json',config)
    for step in range(121):
        if step:
            solver.step()
        if step % 4 == 0:
            np.savez_compressed(dest/f'{step:04d}.npz',fuel=solver.coef_pair.cur.to_numpy(),
                wood=solver.wood_temperature_pair.cur.to_numpy(),occupancy=solver.occupancy.to_numpy(),
                velocity=solver.velocities_pair.cur.to_numpy(),gas_temperature_proxy=solver.temperature_pair.cur.to_numpy())
        if step % 20 == 0:
            print(case,step,flush=True)
    write(dest/'complete.json',dict(frames=31))

def build():
    from scipy.ndimage import distance_transform_edt
    from plyfile import PlyData
    dest = OUT/'dataset'
    if dest.exists():
        raise FileExistsError(f'Refusing to overwrite {dest}')
    dest.mkdir(parents=True)
    meta = json.loads((BASE/'geometry.json').read_text())
    geo = np.load(BASE/'geometry.npz')
    support = np.load(BASE/'occupancy.npy')
    asset = dest/'scene'; asset.mkdir()
    ply_path = SCENE/'3dgs_explicit.ply'
    all_ids = np.load(SCENE/'semantic_bridge_all/gaussian_instance_ids.npy')
    rows = np.flatnonzero(all_ids == 116)
    vertex = PlyData.read(str(ply_path),mmap=True)['vertex'].data[rows].copy()
    np.savez_compressed(asset/'gaussians.npz',vertices=vertex,source_rows=rows)
    # This is distance to a rasterized surface shell, deliberately not signed solid SDF.
    distance = distance_transform_edt(support == 0)*meta['spacingM']
    rgb = np.zeros((*support.shape,3),np.float32)
    count = np.zeros(support.shape,np.float32)
    mapped = geo['gaussian_rows']; ij = geo['gaussian_voxels']
    local = np.searchsorted(rows,mapped)
    color = np.stack([vertex[f'f_dc_{i}'][local] for i in range(3)],-1)*0.28209479177387814+.5
    color = np.clip(color,0,1)
    np.add.at(count,tuple(ij.T),1)
    for c in range(3):
        np.add.at(rgb[...,c],tuple(ij.T),color[:,c])
    rgb /= np.maximum(count,1)[...,None]
    np.savez_compressed(asset/'condition.npz',surface_support=support,
        unsigned_surface_distance=distance.astype(np.float32),gs_dc_rgb=rgb,gs_color_valid=(count>0),
        gaussian_source_rows=mapped,gaussian_voxels_xyz=ij)
    lo=np.array(meta['bounding_box']['min']); dx=meta['spacingM']
    matrix=np.eye(4);matrix[:3,:3]*=dx;matrix[:3,3]=lo
    write(asset/'metadata.json',dict(source_geometry=meta,scene_id='office_01_chair_116',
        array_axes='XYZ (not ZYX)',vector_components='native x,y,z',grid_sampling='nodes; align_corners=True',
        index_to_native_world=matrix.tolist(),viewer_to_native=[[1,0,0,0],[0,0,-1,0],[0,1,0,0],[0,0,0,1]],
        geometry_unit='meter per source metadata; physical scale not independently calibrated',
        source_ply=str(ply_path),source_ply_sha256=sha(ply_path),gaussian_count=len(rows),
        mapped_gaussian_count=len(mapped),material='uniform wood hypothesis, not measured',
        limitations=['Surface shell, not watertight solid geometry','No full-room obstacle field',
                    'GS DC color only in mapped voxels; missing color has explicit validity mask']))
    cases=[('seat_beta16',OPT/'beta-16',dict(beta=16,k=.5,alpha=35,burn_rate=.045,dt=.04),geo['ignition'],'train'),
           ('seat_beta48',OPT/'beta-48',dict(beta=48,k=.5,alpha=35,burn_rate=.045,dt=.04),geo['ignition'],'train')]
    for name,split in [('backrest','train'),('lower','validation_same_scene')]:
        src=OUT/'generated_raw'/name
        assert (src/'complete.json').exists()
        cases.append((name,src,json.loads((src/'parameters.json').read_text()),np.load(src/'ignition.npy'),split))
    index=[]; summaries=[]; ranges={}
    for name,src,params,ignition,split in cases:
        folder=dest/'sequences'/name;folder.mkdir(parents=True)
        np.save(folder/'ignition.npy',ignition)
        previous=support.copy(); frame_records=[]
        for p in sorted(src.glob('[0-9][0-9][0-9][0-9].npz')):
            step=int(p.stem)
            with np.load(p) as raw:
                fields={k:raw[k].copy() for k in raw.files}
            assert all(np.isfinite(v).all() for v in fields.values())
            assert all(fields[k].shape==support.shape for k in ['fuel','wood','occupancy'])
            occ=fields['occupancy']
            assert occ.min()>=0 and np.all(occ<=previous+1e-6)
            assert np.all(occ[support==0]==0)
            assert np.all(fields['wood'][support==0]==0)
            previous=occ
            # Preserve numerical values, negative fuel undershoot included; no silent clipping.
            target=folder/p.name
            np.savez_compressed(target,**fields)
            for key,v in fields.items():
                r=ranges.setdefault(key,[float('inf'),float('-inf')])
                r[0]=min(r[0],float(v.min()));r[1]=max(r[1],float(v.max()))
            frame_records.append(dict(step=step,time_model=step*.04,path=str(target.relative_to(dest)).replace('\\','/'),
                source_path=str(p),source_sha256=sha(p),sha256=sha(target),fields=list(fields)))
        for a,b in zip(frame_records,frame_records[1:]):
            index.append(dict(scene_id='office_01_chair_116',sequence=name,split=split,
                input=a['path'],target=b['path'],dt_model=b['time_model']-a['time_model'],
                ignition=f'sequences/{name}/ignition.npy',parameters=params))
        write(folder/'manifest.json',dict(parameters=params,frames=frame_records,split=split))
        summaries.append(dict(sequence=name,frames=len(frame_records),pairs=len(frame_records)-1,split=split))
        print('packed',name,len(frame_records),flush=True)
    (dest/'pairs.jsonl').write_text(''.join(json.dumps(x)+'\n' for x in index),encoding='utf-8')
    write(dest/'manifest.json',dict(schema='fierygs-pilot/1',sequences=summaries,observed_raw_ranges=ranges,
        common_channels=['fuel','wood','occupancy'],
        field_semantics={'fuel':'Advected source/appearance coefficient, not measured fuel mass or smoke density',
        'wood':'Normalized solid temperature; ignition threshold 1; not kelvin',
        'occupancy':'Remaining solid inventory fraction on original surface shell',
        'velocity':'Optional native XYZ velocity in solver lattice units per model time',
        'gas_temperature_proxy':'Optional algebraic/solver temperature proxy; not measured kelvin'},
        split_warning='One GS scene only. Validation holds out ignition condition, NOT scene. No test set or generalization claim.',
        missing=['independent soot density','measured material parameters','physical gas temperature','multi-scene test set'],
        solver_source_sha256=sha(BASE/'solver_lazy_vtk.py'),builder_sha256=sha(Path(__file__))))
    print('DONE',dest,flush=True)

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('stage',choices=['generate','build']);p.add_argument('--case',choices=['backrest','lower'])
    a=p.parse_args()
    if a.stage=='generate':
        assert a.case
        generate(a.case)
    else:build()
