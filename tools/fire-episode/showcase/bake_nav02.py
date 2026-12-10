"""Hython 22: solve from cached, time-varying apartment surface sources."""
import json
import os
import runpy
import sys
import time
from pathlib import Path
import hou
import numpy as np
from bake_common import ROOT,DEFAULT_REFERENCE,sha

OUT=ROOT/'outputs/fire_demo_showcase/scenes/modern_apartment'
dest=OUT/'pyro_solve'
(dest/'cache').mkdir(parents=True,exist_ok=True)
surface=OUT/'surface/sources.npz'
sources=np.load(surface)
positions=sources['positions']
cell=.045
lo=np.floor((positions.min(0)-[.65,.16,.65])/cell)*cell
hi=np.ceil((positions.max(0)+[.65,.65,.65])/cell)*cell
hi[1]=max(hi[1],10.8)
frames=len(sources['levels'])
hou.setUpdateMode(hou.updateMode.Manual)
hou.hipFile.load(str(DEFAULT_REFERENCE),suppress_save_prompt=True,ignore_load_warnings=True)
hou.takes.setCurrentTake(hou.takes.rootTake())
geo=hou.node('/obj/Flame_with_Smoke')
geo.parmTuple('t').set((0,0,0));geo.parmTuple('r').set((0,0,0));geo.parmTuple('s').set((1,1,1))
solver=geo.node('flame_with_smoke')
src=geo.createNode('python','apartment_surface_source')
src.parm('python').set('''import hou,numpy as np
g=hou.pwd().geometry();g.clear()
if not hasattr(hou.session,'nav02_source'):
 data=np.load(%r);points=data['positions'];levels=data['levels']
 cell=%r;lo=np.floor((points.min(0)-.09)/cell)*cell;hi=points.max(0)+.12
 res=np.ceil((hi-lo)/cell).astype(int)
 ids=np.clip(((points-lo)/cell).astype(int),0,res-1)
 indices=np.ravel_multi_index(ids[:,::-1].T,tuple(res[::-1]))
 hou.session.nav02_source=(levels,lo,res,indices,cell)
levels,lo,res,indices,cell=hou.session.nav02_source
t=np.clip(int(hou.frame())-1,0,len(levels)-1)
arr=np.zeros(np.prod(res),np.float32);np.maximum.at(arr,indices,levels[t]/255.)
arr=arr.reshape(tuple(res[::-1]))
# A one-cell surface shell supplies the adjacent gas on either side of thin upholstery.
arr[:,1:,:]=np.maximum(arr[:,1:,:],arr[:,:-1,:]*.68)
g.addAttrib(hou.attribType.Prim,'name','')
for field,scale in [('fuel',.75),('fuel_mask',.72),('temperature',1.55),('density',.28)]:
 v=g.createVolume(*map(int,res),hou.BoundingBox(*(lo.tolist()+(lo+res*cell).tolist())))
 v.setAttribValue('name',field);v.setAllVoxelsFromString((arr*scale).astype('f4').tobytes())
'''%(surface.as_posix(),cell))
solver.setInput(0,src)
mesh=geo.createNode('file','apartment_depth_collision');mesh.parm('file').set((OUT/'nav02-collision.obj').as_posix())
sdf=geo.createNode('vdbfrompolygons','apartment_sdf');sdf.setInput(0,mesh)
sdf.setParms(dict(voxelsize=cell, unsigneddist=1,distancename='collision',exteriorbandvoxels=4))
shell=geo.createNode('volumewrangle','two_sided_walls');shell.setInput(0,sdf);shell.parm('snippet').set('f@collision -= 0.028;')
solver.setInput(1,shell)
params=dict(divsize=cell,minimumsubsteps=1,substeps=3,cachemaxsize=512,
    srclimitframerange=0,collimitframerange=0,col_activate=1,col_type=1,col_animategeo=0,col_divsize=cell,
    clampsize=1,maxsizex=hi[0]-lo[0],maxsizey=hi[1]-lo[1],maxsizez=hi[2]-lo[2],
    tx=(hi[0]+lo[0])/2,ty=(hi[1]+lo[1])/2,tz=(hi[2]+lo[2])/2,
    source_voperator1=5,source_vscale2=.55,source_rank4=0,source_volume4='density',source_vfield4='density',source_vscale4=.8,source_voperator4=1,
    flames_lifespan=.7,fuel_lifespan=.7,fluelmask_cooling=.8,buoyancylift=.14,tempcooling=.15,dissipation=.02,
    soot_doemit=1,soot_amount=.65,enable_disturbance=1,disturbance=3,disturbance_blocksize=.075,disturbance_controlfield='fuel',
    enable_shredding=1,shredding=3,shredding_blocksize=.12,shredding_controlfield='fuel',
    enable_turbulence=1,turbulence=.9,turbulence_swirlsize=.22,turbulence_controlfield='fuel',enable_wind=1,wind_strength=.08)
for name,value in params.items():
 p=solver.parm(name)
 if p.isLocked():p.lock(False)
 p.set(value,follow_parm_reference=False)
hou.setFps(12);hou.playbar.setFrameRange(1,frames)
hou.hipFile.save(str(dest/'nav02.hipnc'))
hou.setUpdateMode(hou.updateMode.AutoUpdate)
start=time.monotonic()
for frame in range(1,frames+1):
 hou.setFrame(frame);g=solver.geometry()
 if src.errors() or solver.errors():raise RuntimeError((src.errors(),solver.errors()))
 g.saveToFile(str(dest/f'cache/fire.{frame:04d}.bgeo.sc'))
 if frame%12==0:print('Solved',frame,round(time.monotonic()-start,1),flush=True)
report=dict(houdini=hou.applicationVersionString(),fps=12,cellSize=cell,wallSeconds=time.monotonic()-start,
 collisionSha256=sha(OUT/'modern_apartment_depth.glb'),sourceSha256=sha(surface),hipSha256=sha(dest/'nav02.hipnc'))
(dest/'report.json').write_text(json.dumps(report))
target=OUT/'fire_volume'
sys.argv=['export_browser.py',str(dest),'--output',str(target),'--first','1','--last',str(frames),'--stride','1','--translation','0','0','0','--cell-size',str(cell),'--lower',*map(str,lo),'--upper',*map(str,hi),'--fields','density','flame','fuel_mask','--field-scales','16','3','5','--bake-hip',str(DEFAULT_REFERENCE)]
runpy.run_path(str(ROOT/'tools/houdini-fire-test/export_browser.py'),run_name='__main__')
meta=json.loads((target/'metadata.json').read_text()); meta.update(fps=12,sourceFps=12,renderProfile='nav02-fire-v1',sourcePosition=json.loads((OUT/'scene_manifest.json').read_text())['ignition']['point'])
for f in meta['frames']:
 if any(f['clippedFraction']) or sha(target/f['file'])!=f['sha256']:raise ValueError('Invalid frame '+f['file'])
w,h,d=meta['dimensions']
top_peak=max(int(np.fromfile(target/f['file'],np.uint8).reshape(d,h,w,4)[:,-1,:,:3].max()) for f in meta['frames'])
meta['upperSlicePeakUNorm8']=top_peak
if top_peak:raise ValueError(f'Nonempty top slice: {top_peak}')
(target/'metadata.json').write_text(json.dumps(meta,indent=2))
(target/'metadata.sha256').write_text(sha(target/'metadata.json')+'  metadata.json\n')
print('Finished verified apartment volume',flush=True)
