"""Adapt Attila Torok's official Flame with Smoke network to GS material sources."""
import argparse
import json
import time
import sys
from pathlib import Path
import numpy as np
import hou
from chair_material_study import ROOT,OUT,OLD,TOOLS,write,sha

p=argparse.ArgumentParser();p.add_argument('--voxel',type=float,default=.0125);p.add_argument('--frames',type=int,default=481)
p.add_argument('--source-mask-scale',type=float,default=.55,help='Fresh fuel mask multiplier; reference network uses 1.25')
p.add_argument('--fresh-fuel-delay',type=float,help='Nominal unblurred source-to-flame delay in gas seconds; derives mask scale from source maximum and cooling')
p.add_argument('--name',default='pyro');p.add_argument('--case-directory',type=Path)
p.add_argument('--morphology',action='store_true',help='Drive flame shaping from fuel rather than the much weaker smoke field')
p.add_argument('--cache-stride',type=int,default=1,help='Save every Nth frame starting at frame 1; simulation still advances every frame')
p.add_argument('--source-manifest',type=Path,help='Optional source variant; paths are relative to the case directory')
a=p.parse_args()
if a.case_directory:OUT=a.case_directory.resolve()
dest=OUT/a.name;dest.mkdir(exist_ok=True);(dest/'cache').mkdir(exist_ok=True)
manifest_path=OUT/(a.source_manifest or Path('source_manifest.json'))
manifest=json.loads(manifest_path.read_text())
if a.frames>manifest['frames']:raise ValueError('Requested more solver frames than source frames')
source_folder=Path(manifest['source']);source_folder=source_folder if source_folder.is_absolute() else OUT/source_folder
manifest['frames']=a.frames;manifest['rows']=manifest['rows'][:a.frames]
hou.setUpdateMode(hou.updateMode.Manual)
ref=next((ROOT/'reference').rglob('*.hip'))
hou.hipFile.load(str(ref),suppress_save_prompt=True,ignore_load_warnings=True)
hou.takes.setCurrentTake(hou.takes.rootTake())
geo=hou.node('/obj/Flame_with_Smoke');solver=geo.node('flame_with_smoke')
source=geo.createNode('file','GS_CHAIR_MATERIAL_SOURCE');source.parm('file').set(str(source_folder/'source.$F4.bgeo.sc').replace('\\','/'));solver.setInput(0,source)
lo=np.array(manifest['gasLower']);hi=np.array(manifest['gasUpper'])
params=dict(divsize=a.voxel,timescale=1,minimumsubsteps=2,substeps=3,cacheenabled=1,cachemaxsize=512,
    clampsize=1,maxsizex=hi[0]-lo[0],maxsizey=hi[1]-lo[1],maxsizez=hi[2]-lo[2],
    tx=(hi[0]+lo[0])/2,ty=(hi[1]+lo[1])/2,tz=(hi[2]+lo[2])/2,
    srclimitframerange=0,collimitframerange=0,col_activate=1,col_type=1,col_animategeo=0,col_divsize=a.voxel,
    source_voperator1=5,
    source_rank4=0,source_volume4='density',source_vfield4='density',source_vscale4=.12,source_voperator4=1,
    source_vscale2=a.source_mask_scale,soot_doemit=0,flames_lifespan=.85,fuel_lifespan=.85,
    fluelmask_cooling=.8,buoyancylift=.12,
    enable_disturbance=1,disturbance=3.,disturbance_blocksize=.075,
    disturbance_controlfield='fuel',disturbance_controlrangemin=.02,disturbance_controlrangemax=.35,
    turbulence=.45,turbulence_swirlsize=.18,enable_shredding=1,
    shredding=1.5,shredding_blocksize=.1,enable_viscosity=0,viscosity=0.,wind_strength=.12)
if a.morphology:
    # The reference smoke mask suppresses shredding for our low-soot sources.
    # Use the advected fuel for support, with spatial scales resolved by this grid.
    params.update(shredding_controlfield='fuel',shredding_controlrangemin=.02,
        shredding_controlrangemax=.35,shredding=3.,shredding_blocksize=.12,
        turbulence_controlfield='fuel',turbulence_controlrangemin=.02,
        turbulence_controlrangemax=.5,turbulence_remapcontrol=0,
        turbulence=.9,turbulence_swirlsize=.22,
        flames_lifespan=.7,fuel_lifespan=.7)
if manifest.get('roomFire'):
    # Larger room vignette: retain smoke longer so ceiling transport is visible.
    # Same fuel/flame shaping; this is a production setting, not soot calibration.
    params.update(dissipation=.018,source_vscale4=.18)
mask_contract=None
if a.fresh_fuel_delay is not None:
    if not np.isfinite(a.fresh_fuel_delay) or not 0<=a.fresh_fuel_delay<=1:raise ValueError('Fresh fuel delay must be between 0 and 1 gas second')
    # Source mask amplitudes are artistic units. Map them to the network's
    # suppression threshold using its exponential decay, instead of copying
    # a reference-source multiplier that changes the size of the dark core.
    probe=next(row['frame'] for row in manifest['rows'] if row['sourceSum']>0)
    sg=hou.Geometry();sg.loadFromFile(str(source_folder/f'source.{probe:04d}.bgeo.sc'))
    mask=next(v for v in sg.prims() if v.attribValue('name')=='fuel_mask')
    source_max=float(np.frombuffer(mask.allVoxelsAsString(),np.float32).max())
    threshold=float(solver.parm('control_max').eval())
    scale=threshold/(source_max*(1-params['fluelmask_cooling'])**a.fresh_fuel_delay)
    params['source_vscale2']=scale
    mask_contract=dict(nominalDelaySeconds=a.fresh_fuel_delay,sourceMaskMax=source_max,threshold=threshold,sourceProbeFrame=probe,
        scope='Decay-based mapping before advection, resampling and blur; an artistic spatial transition, not a chemical ignition delay.')
for key,value in params.items():
    if solver.parm(key).isLocked():solver.parm(key).lock(False)
    try:solver.parm(key).set(float(value) if isinstance(value,np.floating) else value,follow_parm_reference=False)
    except Exception as e:raise RuntimeError(f'Cannot set {key}: {e}') from e
dynamic=bool(manifest.get('collisionVelocity'))
collision=geo.createNode('file','GS_DYNAMIC_COLLISION' if dynamic else 'GS_STATIC_COLLISION');collision.parm('file').set(str(manifest.get('collisionPath',OLD/'collision/collision.0001.bgeo.sc')).replace('\\','/'))
if dynamic:
    blend=geo.createNode('timeblend','subframe_collision_motion');blend.setInput(0,collision);collision=blend
    blend.setParms(dict(holdfirst=1,firstframe=1,holdlast=1,lastframe=a.frames))
    for key,value in dict(col_animategeo=1,col_usevolumevelocity=1,collisionvel='v').items():
        solver.parm(key).set(value);params[key]=value
sdf=geo.createNode('vdbfrompolygons','chair_scene_sdf');sdf.setInput(0,collision)
sdf.setParms(dict(voxelsize=a.voxel,unsigneddist=1,distancename='collision',exteriorbandvoxels=4))
if dynamic:sdf.setParms(dict(numattrib=1,attribute1='point.v',attributevdbname1='v'))
shell=geo.createNode('volumewrangle','thin_collision_shell');shell.setInput(0,sdf);shell.parm('snippet').set('f@collision -= 0.005;');solver.setInput(1,shell)
if dynamic:
    # Fail before simulation if the point velocity failed to rasterize.
    hou.setUpdateMode(hou.updateMode.AutoUpdate)
    hou.setFrame(min(a.frames,97));prims=shell.geometry().prims()
    names=[p.attribValue('name') for p in prims]
    if 'collision' not in names or 'v' not in names:raise RuntimeError('Missing moving collision fields: '+str(names))
    hou.setUpdateMode(hou.updateMode.Manual)
cache=geo.createNode('file','MATERIAL_CACHE');cache.parm('file').set(str(dest/'cache/fire.$F4.bgeo.sc').replace('\\','/'))
bake=geo.node('pyrobakevolume1');bake.setInput(0,cache);bake.setDisplayFlag(True);bake.setRenderFlag(True)
for node in hou.node('/obj').children():
    if node.type().name()=='geo' and node!=geo:node.setDisplayFlag(False)
hou.setFps(24);hou.playbar.setFrameRange(1,a.frames);hou.playbar.setPlaybackRange(1,a.frames)
hou.hipFile.save(str(dest/'chair_material.hipnc'))
hou.setUpdateMode(hou.updateMode.AutoUpdate)
report=dict(schema='chair-material-pyro-v1',referenceUrl='https://www.sidefx.com/contentlibrary/flame-with-smoke/',
    referenceSha256=sha(ref),implementationSha256=sha(Path(__file__)),parameters=params,
    resolvedSwitches={k:solver.parm(k).eval() for k in ['enable_disturbance','enable_shredding','enable_turbulence','enable_viscosity']},
    voxel_size=a.voxel,fps=24,solid_source=manifest,frames=[],
    scope='Official separate fuel/fuel_mask network; material-driven sources and '+('deforming GS collider with velocity.' if dynamic else 'static GS collider.')+' Visual gas units, 12x accelerated material timeline, no bidirectional CFD.')
report['freshFuelMask']=dict(sourceScale=params['source_vscale2'],contract=mask_contract,controlMin=solver.parm('control_min').eval(),controlMax=solver.parm('control_max').eval(),
    meaning='Advected artistic fresh-reactant mask; high values suppress flame emission. Not temperature or oxygen concentration.')
start=time.perf_counter();ranges={}
for frame in range(1,a.frames+1):
    tick=time.perf_counter();hou.setFrame(frame);g=solver.geometry()
    if solver.errors():raise RuntimeError(solver.errors())
    if (frame-1)%a.cache_stride==0:g.saveToFile(str(dest/f'cache/fire.{frame:04d}.bgeo.sc'))
    row=dict(frame=frame,seconds=time.perf_counter()-tick)
    for prim in g.prims():
        if isinstance(prim,hou.Volume):
            v=np.frombuffer(prim.allVoxelsAsString(),np.float32);assert np.isfinite(v).all()
            name=prim.attribValue('name');r=ranges.setdefault(name,[1e30,-1e30]);r[0]=min(r[0],float(v.min()));r[1]=max(r[1],float(v.max()))
    report['frames'].append(row)
    if frame%12==0 or frame==1:print('PYRO',frame,round(row['seconds'],3),flush=True)
report.update(wall_seconds=time.perf_counter()-start,fieldRanges=ranges,warnings=solver.warnings())
write(dest/'report.json',report);hou.hipFile.save(str(dest/'chair_material.hipnc'))
print('PYRO COMPLETE',report['wall_seconds'],ranges,flush=True)
