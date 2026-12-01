"""Read existing caches (no solver cook); export a compact, fixed-scale thermal track."""
import hashlib,json
from pathlib import Path
import hou
import numpy as np

root=Path('D:/interiorgs_data/houdini-gs/room-fire-v1/scene')
visual=json.loads((root/'volume-patches/metadata.json').read_text())
surface=json.loads((root/'solid-debug.json').read_text())
temperature_bytes=(root/surface['temperatureFile']).read_bytes()
assert hashlib.sha256(temperature_bytes).hexdigest()==surface['temperatureHash']
temperatures=np.frombuffer(temperature_bytes,dtype='<u2').reshape(surface['frames'],-1)
lo=np.array(visual['worldLower']);hi=np.array(visual['worldUpper'])
dims=np.ceil((hi-lo)/.12).astype(int);spacing=(hi-lo)/dims
z,y,x=np.meshgrid(*[lo[i]+(np.arange(dims[i])+.5)*spacing[i] for i in [2,1,0]],indexing='ij')
positions=[x,y,z];points=np.stack([x.ravel(),y.ravel(),z.ravel()],axis=-1)
surface_points=np.array(surface['position']);base=np.floor((surface_points-lo)/spacing).astype(int)
indices=[];distances=[];nodes=[]
for offset in np.ndindex(3,3,3):
    cell=base+np.array(offset)-1;distance=np.linalg.norm(lo+(cell+.5)*spacing-surface_points,axis=1)
    valid=((cell>=0)&(cell<dims)).all(axis=1)&(distance<=.105)
    indices.extend(((cell[valid,2]*dims[1]+cell[valid,1])*dims[0]+cell[valid,0]).tolist())
    distances.extend(distance[valid].tolist());nodes.extend(np.flatnonzero(valid).tolist())
indices=np.array(indices);order=np.lexsort((distances,indices));cells,first=np.unique(indices[order],return_index=True)
node=np.zeros(len(points),dtype=int);node[cells]=np.array(nodes)[order[first]]
supported=np.zeros(len(points),dtype=bool);supported[cells]=True

def sample(prim):
    res=np.array(prim.resolution());origin=np.array(prim.indexToPos((0,0,0)))
    step=np.array(prim.indexToPos((1,1,1)))-origin
    ijk=[(positions[i]-origin[i])/step[i] for i in range(3)]
    base=[np.floor(v).astype(np.int32) for v in ijk];frac=[v-b for v,b in zip(ijk,base)]
    data=np.frombuffer(prim.allVoxelsAsString(),dtype=np.float32).reshape(tuple(res[::-1]))
    out=np.zeros(tuple(dims[::-1]),np.float32)
    for ds in np.ndindex(2,2,2):
        idx=[base[i]+ds[i] for i in range(3)];valid=np.ones(out.shape,dtype=bool);w=np.ones(out.shape,np.float32)
        for i in range(3):
            valid&=(idx[i]>=0)&(idx[i]<res[i]);w*=frac[i] if ds[i] else 1-frac[i]
        out+=np.where(valid,data[np.clip(idx[2],0,res[2]-1),np.clip(idx[1],0,res[1]-1),np.clip(idx[0],0,res[0]-1)]*w,0)
    return np.maximum(out,0)

out=root/'thermal';out.mkdir(exist_ok=True)
meta=dict(schema='houdini-room-thermal-v1',dimensions=dims.tolist(),lower=lo.tolist(),extent=(hi-lo).tolist(),
          layout='zyx',sampling='cell-centres',stride=2,fps=visual['fps'],
          channels=['gasRelativeHeat','solidRelativeHeat'],ambient=.08,
          gasMapping='clamp(Houdini temperature / 4, 0, 1)',
          solidMapping='clamp(0.08 + (surface model kelvin - 293.15) / 900, 0.08, 1)',
          surfaceBandM=.105,sourceVisualSha256=hashlib.sha256((root/'volume-patches/metadata.json').read_bytes()).hexdigest(),
          sourceTemperatureSha256=surface['temperatureHash'],
          note='Actual cached temperature fields; fixed display mappings, not calibrated infrared radiance or measured Celsius. Surface field nearest-node band on 12 cm grid.',frames=[])
packed=bytearray()
for i,(frame,row) in enumerate(zip(visual['frames'],visual['gsNative']['rows'])):
    source=root/'pyro/cache'/f'fire.{frame["sourceFrame"]:04d}.bgeo.sc'
    g=hou.Geometry();g.loadFromFile(str(source))
    prim=next(p for p in g.prims() if p.attribValue('name')=='temperature')
    gas=sample(prim).ravel();solid=np.full(len(points),.08,dtype=np.float32)
    solid[supported]=np.clip(.08+(temperatures[row['solidIndex'],node[supported]].astype(np.float32)-293.15)/900,.08,1)
    data=np.rint(np.stack([np.clip(gas/4,0,1),solid],axis=-1)*255).astype('u1').tobytes()
    packed.extend(data)
    meta['frames'].append(dict(sourceFrame=frame['sourceFrame'],solidIndex=row['solidIndex'],gasMax=float(gas.max()),gasClippedFraction=float((gas>4).mean()),sha256=hashlib.sha256(data).hexdigest()))
    if i%24==0:print('THERMAL EXPORT',i,'/',len(visual['frames']),flush=True)
meta.update(file='frames.bin',sha256=hashlib.sha256(packed).hexdigest(),byteLength=len(packed))
(out/'frames.bin').write_bytes(packed)
(out/'metadata.json').write_text(json.dumps(meta,indent=2),encoding='utf8')
print('EXPORTED',len(packed),'bytes; grid',dims.tolist(),flush=True)
