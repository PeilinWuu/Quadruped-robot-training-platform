"""Same-room geometry transfer tests and state-driven dynamic GS teacher.
Python stages: solid, audit, collision. Hython stages: sources, pyro, export.
"""
import argparse
import importlib.util
import json
import sys
from pathlib import Path
import numpy as np
from gs_native_teacher import sha, write, TOOLS

ROOT=Path('D:/interiorgs_data/houdini-gs/gs-generalization-v2')
BASE=ROOT.parent/'scene-fire'
NATIVE=BASE/'native-chair-20260923'
CASES={'chair116-back':(116,'back',300,False), 'chair117-seat':(117,'seat',300,False),
       'table113-edge':(113,'edge',300,False),'chair116-cut':(116,'back',300,True),
       'chair116-damage':(116,'seat',900,False)}
DX=2/127

def transform(p,damage,pivot,height):
    """Documented visual damage surrogate, shared exactly with the GS shader."""
    sag=np.clip((damage-.25)/.75,0,1)*.65
    q=np.array(p,copy=True);y=np.maximum(0,p[...,1]-pivot)
    q[...,1]=pivot+y*(1-sag)
    q[...,0]+=.18*sag*(y/height)**2
    q[...,2]+=.08*sag*(y/height)**2
    return q

def geometry(case):
    from scipy.ndimage import label,generate_binary_structure
    from scipy.spatial import cKDTree
    owner,ignition,steps,cut=CASES[case]
    s=np.load(BASE/'surfaces.npz');o=np.load(BASE/'overlay.npz')
    select=s['owner'][o['patch']]==owner;tri=o['triangles'][select]
    nt=tri[:,:,[0,2,1]]*[1,-1,1]
    lo=(nt.min((0,1))+nt.max((0,1)))/2-1;lo[2]=-.15
    samples=[]
    for t in nt:
        k=max(1,int(np.ceil(np.linalg.norm(t[[1,2,0]]-t,axis=1).max()/(DX*.3))))
        u,v=np.meshgrid(np.arange(k+1)/k,np.arange(k+1)/k);valid=u+v<=1
        samples.append(t[0]+u[valid,None]*(t[1]-t[0])+v[valid,None]*(t[2]-t[0]))
    indices=np.rint((np.concatenate(samples)-lo)/DX).astype(int)
    assert ((indices>=2)&(indices<126)).all()
    occ=np.zeros((128,)*3,np.float32);occ[tuple(indices.T)]=1
    if cut:
        # Remove an explicit 6 cm horizontal band; no nearest-neighbor bridges.
        ys=lo[2]+np.arange(128)*DX;occ[:,:,(ys>.54)&(ys<.60)]=0
    nodes=np.argwhere(occ);native=lo+nodes*DX;pos=native[:,[0,2,1]]*[1,1,-1]
    center=pos.mean(0)
    if ignition=='back':
        candidates=np.flatnonzero(pos[:,1]>pos[:,1].max()-.13)
    elif ignition=='edge':
        candidates=np.flatnonzero((pos[:,1]>pos[:,1].max()-.07)&(pos[:,0]<pos[:,0].min()+.18))
    else:candidates=np.flatnonzero((pos[:,1]>.39)&(pos[:,1]<.51))
    assert len(candidates)
    point=pos[candidates[np.argmin(np.linalg.norm(pos[candidates][:,[0,2]]-center[[0,2]],axis=1))]]
    seed=(np.linalg.norm(pos-point,axis=1)<.12)
    if ignition=='seat':seed&=(pos[:,1]>.38)&(pos[:,1]<.52)
    labels,ncomp=label(occ,generate_binary_structure(3,1));components=labels[tuple(nodes.T)]
    reachable=np.isin(components,np.unique(components[seed]))
    mask=s['owner']==owner;_,nearest=cKDTree(s['position'][mask]).query(pos);normals=s['normal'][mask][nearest]
    return dict(nodes=nodes,position=pos,normal=normals,seed=seed,reachable=reachable,
        lower=pos[:,1]<.32,occupancy=occ,lo=lo,triangles=tri,components=components,
        ignitionPoint=point,owner=owner,componentCount=ncomp)

def solid(case):
    from argparse import Namespace
    import time
    g=geometry(case);out=ROOT/case;out.mkdir(parents=True,exist_ok=True)
    if (out/'solid.npz').exists():raise RuntimeError('Refusing to overwrite completed solid case')
    np.save(out/'occupancy.npy',g['occupancy'])
    sys.path.insert(0,'D:/fierygs_data/reproductions/playground-20260921/FieryGS')
    spec=importlib.util.spec_from_file_location('generalization_solver',NATIVE/'solver_lazy_vtk.py')
    mod=importlib.util.module_from_spec(spec);sys.modules[spec.name]=mod;spec.loader.exec_module(mod)
    steps=CASES[case][2]
    solver=mod.FireSolver(Namespace(fire_sim_root=str(out),save_npz=False,save_vti=False,dual_smoke=False,epilon_decay=1.),
        128,128,128,'chair-study',k=.5,burn_rate=.045,beta=48,alpha=35,epsilon=5,sim_frames=steps,
        load_path=str(out/'occupancy.npy'),nu=.1)
    solver.sim_wood=True;solver.set_max_iter(30);solver.reset()
    initial=np.zeros((128,)*3,np.float32);initial[tuple(g['nodes'][g['seed']].T)]=1.2
    solver.wood_temperature_pair.cur.from_numpy(initial);solver.wood_temperature_pair.nxt.from_numpy(initial)
    occupancy=[];temperature=[];first=np.full(len(g['nodes']),-1.);start=time.perf_counter()
    for frame in range(steps+1):
        if frame:solver.step()
        if frame%4:continue
        oc=solver.occupancy.to_numpy()[tuple(g['nodes'].T)]
        temp=solver.wood_temperature_pair.cur.to_numpy()[tuple(g['nodes'].T)]
        burning=(temp>=1)&(oc>0);first[(first<0)&burning]=frame*.04
        assert not burning[~g['reachable']].any()
        occupancy.append(oc);temperature.append(temp)
        if frame%100==0:print(case,frame,'burning',int(burning.sum()),flush=True)
    oc=np.asarray(occupancy);temp=np.asarray(temperature)
    assert np.isfinite(oc).all() and np.isfinite(temp).all() and (np.diff(oc,axis=0)<=1e-6).all()
    np.savez_compressed(out/'solid.npz',**{k:g[k] for k in ['position','normal','seed','reachable','lower','nodes','lo','triangles','components']},
        occupancy=oc,temperature=temp,burning=(temp>=1)&(oc>0),firstIgnition=first,time=np.arange(len(oc))*.16)
    write(out/'solid.json',dict(case=case,instance=g['owner'],steps=steps,dt=.04,savedStride=4,beta=48,burnRate=.045,
        solverHash=sha(NATIVE/'solver_lazy_vtk.py'),surfaceHash=sha(BASE/'surfaces.npz'),overlayHash=sha(BASE/'overlay.npz'),
        nodes=len(first),seed=int(g['seed'].sum()),reachable=int(g['reachable'].sum()),components=int(g['componentCount']),
        everIgnited=int((first>=0).sum()),outsideSeed=int(((first>=0)&~g['seed']).sum()),
        unreachableIgnited=int(((first>=0)&~g['reachable']).sum()),remaining=float(oc[-1].mean()),
        ignitionPoint=g['ignitionPoint'].tolist(),center=g['position'].mean(0).tolist(),seconds=time.perf_counter()-start))

def audit():
    report={}
    for case in list(CASES)[:4]:
        meta=json.loads((ROOT/case/'solid.json').read_text());s=np.load(ROOT/case/'solid.npz')
        assert meta['outsideSeed']>0 and meta['unreachableIgnited']==0
        assert (s['firstIgnition'][s['seed']]==0).all()
        report[case]=meta
    assert report['chair116-cut']['reachable']<report['chair116-cut']['nodes']
    assert report['chair116-back']['instance']!=report['chair117-seat']['instance']
    a=np.load(ROOT/'chair116-back/solid.npz');old=np.load(ROOT.parent/'gs-native-teacher-v1/spread/solid.npz')
    assert np.linalg.norm(a['position'][a['seed']].mean(0)-old['position'][old['seed']].mean(0))>.25
    write(ROOT/'generalization.json',dict(passed=True,cases=report,
        scope='Same-room deterministic pipeline transfer across ignition, instances and geometry cuts; not learned model generalization or unseen-scene validation.'))
    print('TRANSFER PASS',flush=True)

def collision(case):
    from scipy.spatial import cKDTree
    from plyfile import PlyData
    out=ROOT/case;s=np.load(out/'solid.npz');ply=PlyData.read(str(BASE/'occluders.ply'))
    pts=np.column_stack([ply['vertex'][k] for k in ['x','y','z']])
    faces=np.stack(ply['face']['vertex_indices'])
    # Separate selected faces from other objects even at shared mesh vertices.
    points=pts[faces].reshape(-1,3);faces=np.arange(len(points)).reshape(-1,3)
    centers=points[faces].mean(1);dist,_=cKDTree(s['triangles'].mean(1)).query(centers)
    _,nearest=cKDTree(s['position']).query(points)
    np.savez_compressed(out/'collision-map.npz',points=points,faces=faces,selected=dist<1e-5,nodeForVertex=nearest)

def sources(case, speed_override=None, source_scales=None, source_modulation=None):
    import hou
    # Appearance work is gated on the preceding geometry transfer tests.
    if case.endswith('damage'):assert json.loads((ROOT/'generalization.json').read_text())['passed']
    out=ROOT/case;s=np.load(out/'solid.npz');meta=json.loads((out/'solid.json').read_text())
    dynamic=case.endswith('damage');speed=speed_override if speed_override is not None else (3. if dynamic else 2.)
    frames=round(float(s['time'][-1])/speed*24)+1
    original=s['position'];pivot=float(original[:,1].min());height=float(np.ptp(original[:,1]))
    lo=np.floor((original.min(0)-.16)/.035)*.035
    dims=np.ceil((original.max(0)+.20-lo)/.035).astype(int);hi=lo+dims*.035
    folder=out/'sources';folder.mkdir(exist_ok=True);collisions=out/'collision';collisions.mkdir(exist_ok=True)
    # Import the same reconstructed scene collider. Retain unrelated faces exactly.
    c=np.load(out/'collision-map.npz');points=c['points'];faces=c['faces']
    centers=points[faces].mean(1)
    selected=c['selected'];nodeForVertex=c['nodeForVertex']
    selectedPoints=np.unique(faces[selected]);selectedPointMask=np.zeros(len(points),bool);selectedPointMask[selectedPoints]=True
    records=[];dynamicRows=[]
    for frame in range(frames):
        time=frame/24*speed;i=min(int((time+1e-8)/.16),len(s['time'])-1)
        occ=s['occupancy'][i];damage=float(1-occ.mean()) if dynamic else 0.
        pos=transform(original,damage,pivot,height) if dynamic else original
        normal=s['normal'].copy();normal[:,1]/=1-np.clip((damage-.25)/.75,0,1)*.65
        normal/=np.linalg.norm(normal,axis=1,keepdims=True)
        release=occ*s['burning'][i]
        if source_modulation is not None:
            total=release.sum();release=release*source_modulation(original,frame/24)
            if release.sum()>0:release*=total/release.sum()
        grid=np.zeros(int(np.prod(dims)),np.float32)
        for offset in [-.03,-.015,.015,.03]:
            q=(pos+normal*offset-lo)/.035-.5;b=np.floor(q).astype(int);frac=q-b
            for x in (0,1):
             for y in (0,1):
              for z in (0,1):
               d=np.array([x,y,z]);ij=b+d
               assert ((ij>=0)&(ij<dims)).all()
               w=np.prod(np.where(d,frac,1-frac),axis=1)*.25*release
               grid+=np.bincount((ij[:,2]*dims[1]+ij[:,1])*dims[0]+ij[:,0],weights=w,minlength=len(grid)).astype(np.float32)
        assert np.isclose(grid.sum(),release.sum(),rtol=1e-5)
        geo=hou.Geometry();geo.addAttrib(hou.attribType.Prim,'name','')
        for name,scale in (source_scales or [('burn',.65),('temperature',.975),('density',.04)]):
            v=geo.createVolume(*map(int,dims),hou.BoundingBox(*(lo.tolist()+hi.tolist())));v.setAttribValue('name',name);v.setAllVoxels((grid*scale).tolist())
        geo.saveToFile(str(folder/f'source.{frame+1:04d}.bgeo.sc'))
        if dynamic or frame==0:
            cp=points.copy();cp[selectedPoints]=transform(points[selectedPoints],damage,pivot,height)
            keep=np.ones(len(faces),bool)
            if dynamic:keep[selected]=occ[nodeForVertex[faces[selected]]].mean(1)>.06
            if case.endswith('cut'):keep[selected&(centers[:,1]>.54)&(centers[:,1]<.60)]=False
            cg=hou.Geometry();hp=cg.createPoints(cp.tolist())
            for face in faces[keep]:
                poly=cg.createPolygon()
                for j in face:poly.addVertex(hp[int(j)])
            cg.saveToFile(str(collisions/f'collision.{frame+1:04d}.bgeo.sc'))
            assert np.array_equal(cp[~selectedPointMask],points[~selectedPointMask])
        burning=s['burning'][i]
        records.append(dict(frame=frame+1,modelTime=time,solidIndex=i,burning=int(burning.sum()),outsideSeed=int(burning[~s['seed']].sum()),
            lower=int(burning[s['lower']].sum()),sourceSum=float(grid.sum()),damage=damage,removed=int((occ<=.06).sum()),
            centroid=(np.average(pos,axis=0,weights=release) if release.sum()>0 else pos.mean(0)).tolist()))
        dynamicRows.append(dict(frame=frame+1,solidIndex=i,damage=damage,maxDisplacement=float(np.linalg.norm(pos-original,axis=1).max())))
    gasLo=(original.min(0)-[.65,.12,.65]).tolist();gasLo[1]=max(-.15,gasLo[1]);gasHi=(original.max(0)+[.65,1.7,.65]).tolist()
    write(out/'source_manifest.json',dict(schema='gs-native-to-pyro-v1',source=str(folder),instance=meta['instance'],frames=frames,fps=24,speed=speed,
        collisionShellM=.005,dimensions=dims.tolist(),lower=lo.tolist(),upper=hi.tolist(),gasLower=gasLo,gasUpper=gasHi,rows=records,
        sourceNodes=len(original),dynamic=dynamic,pivot=pivot,height=height,solidStateSha256=sha(out/'solid.npz'),
        note='Normalized occupancy-weighted emission; same-room transfer test. Dynamic deformation is a damage-driven visual surrogate, not structural mechanics.'))
    write(out/'geometry-motion.json',dict(rows=dynamicRows,selectedColliderFaces=int(selected.sum()),unrelatedColliderVerticesUnchanged=True))

def pyro(case):
    out=ROOT/case;manifest=json.loads((out/'source_manifest.json').read_text());dynamic=manifest['dynamic']
    text=(TOOLS/'run_test.py').read_text(encoding='utf-8')
    text=text.replace("ROOT = Path('D:/interiorgs_data/houdini-fire-test') / time.strftime('%Y%m%d-%H%M%S')",f'ROOT=Path({str(out/"pyro")!r})')
    text=text.replace("if args.domain_lower is not None and args.domain_upper is not None:","solver.setParms(dict(buoyancylift=.18,flames_lifespan=.45,turbulence=1.2,turbulence_swirlsize=.12,disturbance=2.2,disturbance_blocksize=.035,tempcooling=.7,soot_amount=.15,dissipation=.3))\nif args.domain_lower is not None and args.domain_upper is not None:")
    if dynamic:
        text=text.replace("args.collision_ply.resolve().as_posix()",repr((out/'collision/collision.$F4.bgeo.sc').as_posix()))
        text=text.replace('col_animategeo=0','col_animategeo=1')
    text=text.replace("geo.saveToFile(str(ROOT / ('cache/fire.%04d.bgeo.sc' % frame)))","geo.saveToFile(str(ROOT / ('cache/fire.%04d.bgeo.sc' % frame)))\n    vdb.geometry().saveToFile(str(ROOT / ('cache/fire.%04d.vdb' % frame)))")
    (out/'executed_setup.py').write_text(text,encoding='utf-8')
    sys.argv=['run_test.py','--frames',str(manifest['frames']),'--voxel-size','.035','--solid-source',str(out/'source_manifest.json'),
        '--collision-ply',str(out/'collision/collision.0001.bgeo.sc'),'--domain-lower',*map(str,manifest['gasLower']),'--domain-upper',*map(str,manifest['gasUpper'])]
    exec(compile(text,str(out/'executed_setup.py'),'exec'),{'__name__':'__main__'})

def export(case):
    import hou
    out=ROOT/case;m=json.loads((out/'source_manifest.json').read_text());s=np.load(out/'solid.npz')
    debug=np.stack([s['burning'].astype(np.uint8),np.rint(s['occupancy']*255).astype(np.uint8)],axis=-1)
    (out/'solid-debug.bin').write_bytes(debug.tobytes());write(out/'solid-debug.json',dict(position=s['position'].tolist(),frames=len(debug),sha256=sha(out/'solid-debug.bin'),
        motion=dict(damage=(1-s['occupancy'].mean(1)).tolist(),pivot=m['pivot'],height=m['height']) if m['dynamic'] else None))
    sys.argv=['export_browser.py',str(out/'pyro'),'--first','1','--last',str(m['frames']),'--stride','4','--cell-size','.045',
        '--output',str(out/'volume'),'--lower',*map(str,m['gasLower']),'--upper',*map(str,m['gasUpper']),'--translation','0','0','0']
    exec(compile((TOOLS/'export_browser.py').read_text(),str(TOOLS/'export_browser.py'),'exec'),{'__name__':'__main__'})
    ranges={}
    for frame in range(1,m['frames']+1):
        g=hou.Geometry();g.loadFromFile(str(out/f'pyro/cache/fire.{frame:04d}.bgeo.sc'))
        for p in g.prims():
            x=np.frombuffer(p.allVoxelsAsString(),np.float32);assert np.isfinite(x).all();name=p.attribValue('name')
            r=ranges.setdefault(name,[float('inf'),float('-inf')]);r[0]=min(r[0],float(x.min()));r[1]=max(r[1],float(x.max()))
    assert set(ranges)=={'density','flame','temperature','vel.x','vel.y','vel.z'}
    write(out/'field-audit.json',dict(passed=True,frames=m['frames'],ranges=ranges))

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('stage',choices=['solid','audit','collision','sources','pyro','export']);p.add_argument('--case',choices=list(CASES));a=p.parse_args()
    if a.stage=='audit':audit()
    else:globals()[a.stage](a.case)
