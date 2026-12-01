"""Hython: fixed-grid, separate-field export; no per-frame normalization."""
import argparse
import hashlib
import json
from pathlib import Path
import hou
import numpy as np

p=argparse.ArgumentParser()
p.add_argument('root',type=Path)
p.add_argument('--first',type=int,default=49)
p.add_argument('--last',type=int,default=144)
p.add_argument('--stride',type=int,default=2)
p.add_argument('--output',type=Path,default=Path('D:/interiorgs_data/houdini-gs/volume'))
p.add_argument('--cell-size',type=float,default=0.025)
p.add_argument('--lower',type=float,nargs=3)
p.add_argument('--upper',type=float,nargs=3)
p.add_argument('--translation',type=float,nargs=3,default=[2.95,.65,3.4])
p.add_argument('--field-scales',type=float,nargs=3,default=[4.,1.,2.])
p.add_argument('--fields',nargs=3,default=['density','flame','temperature'])
p.add_argument('--report-name',default='report.json')
p.add_argument('--bake-hip',type=Path,help='Export the supported Pyro Bake look with the fields')
p.add_argument('--bake-node',default='/obj/Flame_with_Smoke/pyrobakevolume1')
p.add_argument('--display-exposure',type=float,default=1.)
a=p.parse_args()
a.output.mkdir(parents=True,exist_ok=True)
look=None
if a.bake_hip:
    hou.setUpdateMode(hou.updateMode.Manual)
    hou.hipFile.load(str(a.bake_hip.resolve()),suppress_save_prompt=True,ignore_load_warnings=True)
    bake=hou.node(a.bake_node)
    if bake is None:raise ValueError('Missing Pyro Bake node')
    # This adapter covers the reference's linear flame intensity and color ramp.
    # Unsupported shader features must not silently become a different look.
    required=dict(enablefire=1,firekmode=1,firekrangex=0,firekrangey=1,firecolormode=0,enablefiremask=0,enablesecfire=0,enablescatter=0,bakefiredensity=0)
    for key,value in required.items():
        if bake.parm(key) is None or bake.parm(key).eval()!=value:raise ValueError('Unsupported Pyro Bake setting: '+key)
    samples=np.linspace(0,1,256)
    if not np.allclose([bake.parm('firekramp').eval().lookup(float(t)) for t in samples],samples,atol=1e-6):raise ValueError('Nonlinear intensity ramp is not supported')
    bindings=[bake.parm(k).eval() for k in ['firek_volumename','firecolor_volumename']]
    if bindings!=a.fields[1:]:raise ValueError('Look and exported field bindings differ')
    look=dict(schema='pyro-look-v1',intensityField=bindings[0],colorField=bindings[1],
        intensityScale=bake.parm('kfire').eval(),colorRange=[bake.parm('firecolorrangex').eval(),bake.parm('firecolorrangey').eval()],
        colorRamp=[list(bake.parm('firecolorramp').eval().lookup(float(t))) for t in samples],
        densityScale=bake.parm('densityscale').eval(),displayExposure=a.display_exposure,
        referenceHip=str(a.bake_hip.resolve()),referenceSha256=hashlib.sha256(a.bake_hip.read_bytes()).hexdigest(),referenceNode=a.bake_node,
        scope='Pyro Bake emission bindings/ramp/intensity and smoke scale; preview scattering and GS display-space reconstruction remain approximations.')
    if not np.isfinite(a.display_exposure) or a.display_exposure<0:raise ValueError('Invalid display exposure')
# One grid and scale for the full sequence, Y up. The source footprint is 0.96m wide.
lo=np.array([-1.2,-0.15,-1.2]); hi=np.array([1.2,3.25,1.2])
if a.lower is not None:lo=np.array(a.lower)
if a.upper is not None:hi=np.array(a.upper)
dims=np.ceil((hi-lo)/a.cell_size).astype(int); spacing=(hi-lo)/dims
z,y,x=np.meshgrid(*[lo[i]+(np.arange(dims[i])+.5)*spacing[i] for i in [2,1,0]],indexing='ij')
positions=[x,y,z]
scales=np.array(a.field_scales,dtype=np.float32)
assert np.isfinite(scales).all() and (scales>0).all()

def sample(prim):
    res=np.array(prim.resolution())
    origin=np.array(prim.indexToPos((0,0,0)))
    step=np.array(prim.indexToPos((1,1,1)))-origin
    ijk=[(positions[i]-origin[i])/step[i] for i in range(3)]
    base=[np.floor(v).astype(np.int32) for v in ijk]
    frac=[v-b for v,b in zip(ijk,base)]
    data=np.frombuffer(prim.allVoxelsAsString(),dtype=np.float32).reshape(tuple(res[::-1]))
    out=np.zeros(tuple(dims[::-1]),np.float32)
    for dz in (0,1):
      for dy in (0,1):
       for dx in (0,1):
        ds=[dx,dy,dz]; idx=[base[i]+ds[i] for i in range(3)]
        valid=np.ones(out.shape,dtype=bool); w=np.ones(out.shape,np.float32)
        for i in range(3):
            valid &= (idx[i]>=0)&(idx[i]<res[i])
            w *= frac[i] if ds[i] else 1-frac[i]
        out += np.where(valid,data[np.clip(idx[2],0,res[2]-1),np.clip(idx[1],0,res[1]-1),np.clip(idx[0],0,res[0]-1)]*w,0)
    return np.maximum(out,0)

meta=dict(schema='houdini-pyro-browser-v1',dimensions=dims.tolist(),
    worldLower=(lo+a.translation).tolist(),worldUpper=(hi+a.translation).tolist(),
    sourceLower=lo.tolist(),sourceUpper=hi.tolist(),translation=a.translation,
    fieldScales=scales.tolist(),channels=[*a.fields,'skyTransmittance'],
    encoding='RGB sqrt(value / fixedScale) UNORM8; alpha linear exp(-5 * vertical smoke optical depth)',
    layout='Z,Y,X,RGBA; X fastest; Y-up; voxel centres; fixed grid',
    fps=24/a.stride,sourceFps=24,sourceRun=str(a.root),
    simulation=json.loads((a.root/a.report_name).read_text()),
    notes='Non-commercial Apprentice cache. Artistic fields, not calibrated temperatures. Clamped playback; no loop seam concealment.',frames=[])
meta['simulation'].pop('frames',None)
if look:meta.update(pyroLook=look,renderProfile='material-fire-v1')
if (meta['simulation'].get('solid_source') or {}).get('schema')=='gs-native-to-pyro-v1':
    source=meta['simulation']['solid_source']
    meta['gsNative']={k:v for k,v in source.items() if k!='rows'}
    meta['gsNative']['rows']=[source['rows'][i-1] for i in range(a.first,a.last+1,a.stride)]
    meta['simulation']['solid_source']={k:v for k,v in source.items() if k!='rows'}
elif meta['simulation'].get('solid_source'):
    source=meta['simulation']['solid_source']
    meta['solidPlayback']=dict(speed=source['speed'],firstTime=(a.first-1)/source['fps']*source['speed'],
        lastTime=(min(a.last,source['frames'])-1)/source['fps']*source['speed'],metadataUrl='/houdini-assets/solid/metadata.json')
    if source.get('schema')=='scene-to-pyro-v1':
        meta['solidPlayback'].update(sceneSimulation=source['sceneSimulation'],solidStateSha256=source['solidStateSha256'],metadataUrl='/houdini-assets/scene-fire/'+source['sceneSimulation']+'/metadata.json')
    meta['simulation']['solid_source']={k:v for k,v in source.items() if k!='rows'}
for frame in range(a.first,a.last+1,a.stride):
    source=a.root/f'cache/fire.{frame:04}.bgeo.sc'
    geo=hou.Geometry();geo.loadFromFile(str(source))
    prims={p.attribValue('name'):p for p in geo.prims()}
    fields=np.stack([sample(prims[k]) for k in a.fields],axis=-1)
    if not np.isfinite(fields).all(): raise ValueError('nonfinite simulation')
    sky=np.exp(-5*np.cumsum(fields[:,::-1,:,0],axis=1)[:,::-1,:]*spacing[1])
    rgba=np.empty((*fields.shape[:-1],4),np.uint8)
    rgba[...,:3]=np.rint(np.sqrt(np.clip(fields/scales,0,1))*255).astype(np.uint8)
    rgba[...,3]=np.rint(sky*255).astype(np.uint8)
    blob=rgba.tobytes();name=f'frame_{len(meta["frames"]):03}.bin'
    (a.output/name).write_bytes(blob)
    meta['frames'].append(dict(file=name,sourceFrame=frame,sha256=hashlib.sha256(blob).hexdigest(),
        sourceSha256=hashlib.sha256(source.read_bytes()).hexdigest(),max=fields.max(axis=(0,1,2)).tolist(),
        clippedFraction=(fields>scales).mean(axis=(0,1,2)).tolist()))
    print(frame,flush=True)
(a.output/'metadata.json').write_text(json.dumps(meta,indent=2),encoding='utf-8')
print('EXPORTED',a.output,flush=True)
