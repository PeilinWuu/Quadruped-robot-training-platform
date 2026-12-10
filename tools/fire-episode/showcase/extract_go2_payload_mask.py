"""Usage: python extract_go2_payload_mask.py MOTHER.glb SPLIT.glb LOW.glb OUTPUT_DIR"""
import json, struct, sys
from pathlib import Path
import numpy as np


MOTHER, SPLIT, LOW, OUT = map(Path, sys.argv[1:5])
PARTS=[4,9,10,12,14,16,18,20]
def glb(path):
    blob=path.read_bytes(); n=struct.unpack_from('<I',blob,12)[0]
    return json.loads(blob[20:20+n]),memoryview(blob)[28+n:]
def accessor(doc,binary,index):
    a=doc['accessors'][index];v=doc['bufferViews'][a['bufferView']]
    types={5126:np.float32,5125:np.uint32,5123:np.uint16}
    dims={'VEC3':3,'VEC2':2,'SCALAR':1}
    return np.frombuffer(binary,dtype=types[a['componentType']],count=a['count']*dims[a['type']],
        offset=v.get('byteOffset',0)+a.get('byteOffset',0)).reshape(-1,dims[a['type']])

# Requires numpy, scipy, Pillow and manifold3d.
import io
import manifold3d as md
from PIL import Image
from scipy.ndimage import minimum_filter, gaussian_filter, distance_transform_edt


mother, mb = glb(MOTHER)
split, sb = glb(SPLIT)
low, lb = glb(LOW)
prim = mother['meshes'][0]['primitives'][0]
def attribute(doc, data, primitive, key):
    return accessor(doc, data, primitive['attributes'][key])
pos = attribute(mother, mb, prim, 'POSITION')
faces = accessor(mother, mb, prim['indices']).reshape(-1,3)
props = np.column_stack([pos, attribute(mother, mb, prim, 'NORMAL'), attribute(mother, mb, prim, 'TEXCOORD_0')])
parts = {mesh['name']:attribute(split,sb,mesh['primitives'][0],'POSITION') for mesh in split['meshes']}
mask_points = np.concatenate([parts[f'part_{i}'] for i in PARTS])
reference = attribute(low,lb,low['meshes'][0]['primitives'][0],'POSITION')
assert np.allclose(np.ptp(pos,axis=0),np.ptp(reference,axis=0),atol=.035)

def make_solid(vertices, triangles):
    coords=np.ascontiguousarray(vertices,dtype='f4')
    _, first, inverse=np.unique(np.round(coords[:,:3].astype('f8'),8),axis=0,return_index=True,return_inverse=True)
    representative=first[inverse]
    duplicates=np.flatnonzero(representative!=np.arange(len(coords)))
    coords[:,:3]=coords[representative,:3]
    mesh=md.Mesh(coords,np.ascontiguousarray(triangles,dtype='u4'),duplicates.astype('u4'),representative[duplicates].astype('u4'))
    solid = md.Manifold(mesh)
    if solid.status()!=md.Error.NoError:
        raise RuntimeError(str(solid.status()))
    return solid

# Use a continuous cutting surface beneath the white parts. At points away from
# their footprint the surface rises above the dog. No independently cut triangles.
cell=.0025
xz=mask_points[:,[0,2]]
start=xz.min(0)-.02
shape=np.ceil((xz.max(0)+.02-start)/cell).astype(int)+1
height=np.full(shape,np.inf)
ix=np.rint((xz-start)/cell).astype(int)
np.minimum.at(height, tuple(ix.T), mask_points[:,1])
near=minimum_filter(height,size=3)
distance,nearest=distance_transform_edt(~np.isfinite(near),return_indices=True)
height=gaussian_filter(near[tuple(nearest)]+np.maximum(0,distance-1)*.018,sigma=.7)
# Construct a closed mask prism using a height field; manifold interpolates
# original corner UVs on split faces. Interior cut faces receive rail material.
x,z=np.meshgrid(*(start[i]+np.arange(shape[i])*cell for i in range(2)),indexing='ij')
top=.78
field=np.stack([x,np.minimum(height+.0005,top-.001),z],axis=-1).reshape(-1,3)
ii=np.arange(len(field)).reshape(*shape); a,b,c,d=ii[:-1,:-1].ravel(),ii[1:,:-1].ravel(),ii[:-1,1:].ravel(),ii[1:,1:].ravel()
bottom=np.vstack([np.stack([a,b,d],1),np.stack([a,d,c],1)])
edge=np.concatenate([ii[0,:],ii[1:,-1],ii[-1,-2::-1],ii[-2:0:-1,0]])
n=len(field);next_edge=np.roll(edge,-1)
sides=np.vstack([np.stack([edge,next_edge,next_edge+n],1),np.stack([edge,next_edge+n,edge+n],1)])
upper=field.copy();upper[:,1]=top
cutter=make_solid(np.vstack([field,upper]),np.vstack([bottom,bottom[:,::-1]+n,sides]))
source=make_solid(props,faces)
pieces=(source ^ cutter).decompose()
solid=max(pieces,key=lambda item:item.volume())
# Simplify closed geometry in the source metric. Manifold retains UV corner
# properties and introduces independent property vertices across atlas seams.
lo_tol,hi_tol=.00005,.006
for _ in range(12):
    tol=(lo_tol+hi_tol)/2
    lod=solid.simplify(tol)
    count=lod.num_tri()
    if 29000<=count<=34000: break
    if count>34000: lo_tol=tol
    else: hi_tol=tol
mesh=lod.to_mesh()
vertices=mesh.vert_properties.copy()
reduced=mesh.tri_verts.copy()
# The forward outlet is the circular end of part_12, opposite the rear tank.
barrel=parts['part_12']
front=barrel[barrel[:,0]<barrel[:,0].min()+.002]
tip=(front.min(0)+front.max(0))/2
tip[0]=barrel[:,0].min()
housing=parts['part_20'];pivot=(housing.min(0)+housing.max(0))/2
pivot[1:]=tip[1:]
lo,hi=vertices[:,:3].min(0),vertices[:,:3].max(0)
scale=.38/(hi[0]-lo[0]);center=(hi+lo)/2
def to_rig(points):
    return (points-[center[0],lo[1],(parts['part_4'][:,2].min()+parts['part_4'][:,2].max())/2])*[-scale,scale,-scale]+[0,.083,0]
vertices[:,:3]=to_rig(vertices[:,:3]);vertices[:,[3,5]]*=-1
bad=np.linalg.norm(vertices[:,3:6],axis=1)<.1
vertices[bad,3:6]=[0,-1,0]
vertices[:,3:6]/=np.linalg.norm(vertices[:,3:6],axis=1,keepdims=True)
OUT.mkdir(parents=True,exist_ok=True)
used, remap=np.unique(reduced,return_inverse=True)
v=vertices[used]; indices=remap.reshape(-1,3)
# Check topology in geometric space, independent of UV seam duplication.
geom,ids=np.unique(v[:,:3],axis=0,return_inverse=True);t=ids[indices]
edges=np.sort(np.concatenate([t[:,[0,1]],t[:,[1,2]],t[:,[2,0]]]),axis=1)
counts=np.unique(edges,axis=0,return_counts=True)[1]
print('LOD',len(t),'boundaries',sum(counts==1),'nonmanifold',sum(counts>2),flush=True)
assert 20000<=len(indices)<=35000 and (counts==2).all()
doc={k:mother[k] for k in ['asset','materials','textures','images']};doc.update(scene=0,scenes=[{'nodes':[0]}],nodes=[{'name':'Go2FirePayload','mesh':0}],bufferViews=[],accessors=[])
if 'samplers' in mother: doc['samplers']=mother['samplers']
binary=bytearray()
def view(data,target=None):
    binary.extend(b'\0'*(-len(binary)%4))
    row=dict(buffer=0,byteOffset=len(binary),byteLength=len(data))
    if target:row['target']=target
    doc['bufferViews'].append(row);binary.extend(data);return len(doc['bufferViews'])-1
def attr(data,typecode,component,target,with_bounds=False):
    row=dict(bufferView=view(data.tobytes(),target),type=typecode,componentType=component,count=len(data))
    if with_bounds: row.update(min=data.min(0).tolist(),max=data.max(0).tolist())
    doc['accessors'].append(row);return len(doc['accessors'])-1
attrs={k:attr(v[:,s],typ,5126,34962,k=='POSITION') for k,s,typ in [('POSITION',slice(0,3),'VEC3'),('NORMAL',slice(3,6),'VEC3'),('TEXCOORD_0',slice(6,8),'VEC2')]}
# Tangents are accumulated per UV-chart vertex. Degenerate UVs on the hidden
# underside get an orthogonal basis instead of an undefined normal-map direction.
triangle=v[indices]
e1,e2=triangle[:,1]-triangle[:,0],triangle[:,2]-triangle[:,0]
det=e1[:,6]*e2[:,7]-e1[:,7]*e2[:,6]
inv=np.divide(1,det,out=np.zeros_like(det),where=np.abs(det)>1e-9)
tan,bitan=np.zeros_like(v[:,:3]),np.zeros_like(v[:,:3])
for column in indices.T:
    np.add.at(tan,column,(e1[:,:3]*e2[:,7:8]-e2[:,:3]*e1[:,7:8])*inv[:,None])
    np.add.at(bitan,column,(e2[:,:3]*e1[:,6:7]-e1[:,:3]*e2[:,6:7])*inv[:,None])
normal=v[:,3:6]
tan-=normal*(tan*normal).sum(1,keepdims=True)
short=np.linalg.norm(tan,axis=1)<1e-5
tan[short]=np.cross(normal[short],np.eye(3)[np.argmin(np.abs(normal[short]),axis=1)])
tan/=np.linalg.norm(tan,axis=1,keepdims=True)
hand=np.where((np.cross(normal,tan)*bitan).sum(1)<0,-1,1)
attrs['TANGENT']=attr(np.column_stack([tan,hand]).astype('<f4'),'VEC4',5126,34962)
idx=attr(indices.astype('<u2').ravel(),'SCALAR',5123,34963)
doc['meshes']=[dict(primitives=[dict(attributes=attrs,indices=idx,material=0)])]
textures=[]
for image,role in zip(doc['images'],['baseColorTexture','metallicRoughnessTexture','normalTexture']):
    src=mother['bufferViews'][image['bufferView']];offset=src.get('byteOffset',0)
    im=Image.open(io.BytesIO(mb[offset:offset+src['byteLength']])).convert('RGB')
    im.thumbnail((1024,1024),Image.Resampling.LANCZOS)
    if role=='normalTexture':
        normal=np.asarray(im,dtype=np.float32)/127.5-1
        normal/=np.maximum(np.linalg.norm(normal,axis=2,keepdims=True),1e-6)
        im=Image.fromarray(np.rint((normal+1)*127.5).astype('u1'))
    buf=io.BytesIO();im.save(buf,'JPEG',quality=98,subsampling=0,optimize=True)
    image.update(bufferView=view(buf.getvalue()),mimeType='image/jpeg')
    textures.append(dict(name=role,width=im.width,height=im.height))
doc['buffers']=[dict(byteLength=len(binary))]
j=json.dumps(doc,separators=(',',':')).encode();j+=b' '*(-len(j)%4);binary.extend(b'\0'*(-len(binary)%4))
asset=struct.pack('<4sII',b'glTF',2,28+len(j)+len(binary))+struct.pack('<I4s',len(j),b'JSON')+j+struct.pack('<I4s',len(binary),b'BIN\0')+binary
(OUT/'go2_fire_payload.glb').write_bytes(asset)
meta=dict(schema='go2-fire-payload-v1',space='Go2 robotRoot; metres; Y up; +X forward',triangleCount=len(indices),scale=scale,
    sourceTriangles=len(faces),extractedTriangles=solid.num_tri(),splitMaskParts=PARTS,glbBytes=len(asset),boundaryEdges=int(sum(counts==1)),nonmanifoldEdges=int(sum(counts>2)),
    nozzleTip=to_rig(tip).tolist(),gimbalPivot=to_rig(pivot).tolist(),dimensionsM=np.ptp(v[:,:3],axis=0).tolist(),textures=textures)
(OUT/'go2_fire_payload.json').write_text(json.dumps(meta,indent=2)+'\n')
print(json.dumps(meta))
