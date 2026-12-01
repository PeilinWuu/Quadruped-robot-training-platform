"""Conservative 2-D navigation from the actual GLB; no office collision reuse."""
import hashlib
import json
from pathlib import Path
import numpy as np
import trimesh
from scipy.ndimage import distance_transform_edt

ROOT = Path(__file__).resolve().parents[2]
source = ROOT / 'outputs/home_flat_model_v04/Qiju80_Flat_v04.glb'
out = ROOT / 'outputs/fire_episode_v1'
out.mkdir(parents=True, exist_ok=True)
scene = trimesh.load(source, force='scene', process=False)
# Entire body/legs swept envelope. Floor below 6 cm is assumed traversable.
lower, upper, cell, radius = [0, -8.4], [9.6, 0], .04, .34
width, height = [round((b-a)/cell) for a,b in zip(lower,upper)]
occupied = np.zeros((height,width),bool)
count = 0
for node in scene.graph.nodes_geometry:
    transform, key = scene.graph[node]
    mesh = scene.geometry[key]
    vertices = trimesh.transform_points(mesh.vertices, transform)
    triangles = vertices[mesh.faces]
    mask = (triangles[:,:,1].max(axis=1) >= .06) & (triangles[:,:,1].min(axis=1) <= .65)
    for tri in triangles[mask]:
        # Clip against body-height slab before projecting (e.g. slanted furniture).
        polygon = list(tri)
        for boundary, sign in [(.06,1),(.65,-1)]:
            result=[]
            for a,b in zip(polygon,polygon[1:]+polygon[:1]):
                ia,ib = sign*(a[1]-boundary)>=0,sign*(b[1]-boundary)>=0
                if ia: result.append(a)
                if ia != ib: result.append(a+(b-a)*(boundary-a[1])/(b[1]-a[1]))
            polygon=result
            if not polygon: break
        if not polygon: continue
        points=np.array(polygon)[:,[0,2]]
        # Mark every grid cell intersecting projected edges/interior conservatively.
        lo=np.floor((points.min(axis=0)-lower)/cell).astype(int)
        hi=np.floor((points.max(axis=0)-lower)/cell).astype(int)
        lo=np.maximum(lo,0); hi=np.minimum(hi,[width-1,height-1])
        if np.any(hi<lo): continue
        xx,zz=np.meshgrid(np.arange(lo[0],hi[0]+1),np.arange(lo[1],hi[1]+1))
        p=np.stack([lower[0]+(xx+.5)*cell,lower[1]+(zz+.5)*cell],axis=-1)
        inside=np.ones(xx.shape,bool); orientation=None
        area=sum(a[0]*b[1]-b[0]*a[1] for a,b in zip(points,np.roll(points,-1,axis=0)))
        sign=1 if area>=0 else -1
        for a,b in zip(points,np.roll(points,-1,axis=0)):
            edge=b-a
            cross=edge[0]*(p[...,1]-a[1])-edge[1]*(p[...,0]-a[0])
            inside &= sign*cross >= -cell*.7072*np.linalg.norm(edge)
        occupied[zz,xx] |= inside
        count+=1
# Treat exterior boundaries as obstacles; inflate by the circumscribed footprint.
padded=np.pad(~occupied,1,constant_values=False)
clearance=distance_transform_edt(padded)[1:-1,1:-1]*cell
blocked=clearance <= radius+cell*.7072
data=dict(schema='apartment-navigation-v1',source=str(source.relative_to(ROOT)),
    sourceSha256=hashlib.sha256(source.read_bytes()).hexdigest(),lower=lower,upper=upper,
    cell=cell,width=width,height=height,robotRadius=radius,bodyHeightBand=[.06,.65],
    projectedTriangles=count,blocked=blocked.astype(int).ravel().tolist(),
    scope='Conservative projected static mesh with disk inflation. Kinematic flat-floor navigation; no dynamics or stair traversal.')
(out/'navigation.json').write_text(json.dumps(data,separators=(',',':')),encoding='utf-8')
print(json.dumps({k:v for k,v in data.items() if k!='blocked'},indent=2))
for x,z in [(6.2,-3.4),(5.4,-3.75),(4.25,-3.75),(3.5,-3.75),(8.2,-6.8)]:
    ix,iz=int((x-lower[0])/cell),int((z-lower[1])/cell)
    print([x,z],'free',not bool(blocked[iz,ix]),'clearance',clearance[iz,ix])
