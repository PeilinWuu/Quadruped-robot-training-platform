"""Offline artistic surface simulation. State indices are original render triangle indices."""
import hashlib
import json
import struct
import numpy as np
import trimesh
from scipy.spatial import cKDTree
from scipy.sparse import coo_matrix
from apartment_semantics import OUT, geometry


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def depth_bvh(mesh):
    tris=mesh.triangles.astype('<f4')
    nodes=[]; ordered=[]
    def rec(t):
        i=len(nodes); nodes.append(None)
        lo=t.min(axis=(0,1));hi=t.max(axis=(0,1))
        if len(t)<=12:
            nodes[i]=struct.pack('<6f4I',*lo,*hi,0,0,len(ordered),len(t))
            ordered.extend(t)
        else:
            c=t.mean(axis=1);ax=np.ptp(c,axis=0).argmax();mid=len(t)//2
            perm=np.argpartition(c[:,ax],mid)
            a=rec(t[perm[:mid]]);b=rec(t[perm[mid:]])
            nodes[i]=struct.pack('<6f4I',*lo,*hi,a,b,0,0)
        return i
    rec(tris)
    blob=struct.pack('<4I',0x31525646,len(tris),len(nodes),1)+np.array(ordered,dtype='<f4').tobytes()+b''.join(nodes)
    (OUT/'depth.bin').write_bytes(blob)
    (OUT/'depth.json').write_text(json.dumps(dict(sha256=hashlib.sha256(blob).hexdigest(),sourceSha256=sha(OUT/'modern_apartment_depth.glb'))))


def prepare():
    manifest=json.loads((OUT/'scene_manifest.json').read_text())
    objs=json.loads((OUT/'scene_semantics.json').read_text(encoding='utf8'))['objects']
    _,render=geometry('render');_,depth=geometry('depth')
    for level in ['render','depth']:
        assert sha(OUT/f'modern_apartment_{level}.glb')==manifest['assets'][level]['sha256']
    collider=trimesh.util.concatenate(depth)
    collider.export(OUT/'nav02-collision.obj')
    depth_bvh(collider)
    ignition=np.array(manifest['ignition']['point'])
    cells=[];owners=[];face_ids=[];rows=[];cols=[];offset=0;slots=[]
    for i,(m,o) in enumerate(zip(render,objs)):
        if o['flammabilityClass']=='non_combustible':continue
        lo,hi=m.bounds
        if np.linalg.norm(np.maximum(0,np.maximum(lo-ignition,ignition-hi)))>3.6:continue
        # Subdivide large triangles such as the carpet, retaining the render face ID.
        v,f,idx=trimesh.remesh.subdivide_to_size(m.vertices,m.faces,.17,return_index=True)
        vertices,inv=np.unique(v.round(5),axis=0,return_inverse=True)
        f=inv[f]; centers=vertices[f].mean(1)
        # Vertex and face-centre graph carries the surface front across shared edges.
        points=np.vstack([vertices,centers]); faceNodes=offset+len(vertices)+np.arange(len(f))
        rows.extend(np.repeat(faceNodes,3));cols.extend((offset+f).ravel())
        cells.append(points);owners.extend([i]*len(points));face_ids.append((faceNodes,idx))
        slots.append(dict(mesh=i,node=o['node'],faceCount=len(m.faces)))
        offset+=len(points)
    pos=np.vstack(cells);owner=np.array(owners);row=np.array(rows);col=np.array(cols)
    length=np.linalg.norm(pos[row]-pos[col],axis=1)
    # Delayed conduction along the actual surface. Units are artistic timing controls.
    arrival=np.full(len(pos),np.inf)
    arrival[(owner==82)&(np.linalg.norm(pos-ignition,axis=1)<.12)]=0
    assert np.isfinite(arrival).any()
    link_a=[];link_b=[];weights=[]
    # Use sparse representatives to sample radiant exchange between disconnected bodies.
    for a,A in enumerate(slots):
        ai=np.where(owner==A['mesh'])[0]; _,unique=np.unique(np.round(pos[ai]/.10),axis=0,return_index=True)
        ai=ai[unique]
        for B in slots[:a]:
            bi=np.where(owner==B['mesh'])[0]; _,unique=np.unique(np.round(pos[bi]/.10),axis=0,return_index=True)
            bi=bi[unique];dist,nn=cKDTree(pos[ai]).query(pos[bi],k=min(3,len(ai)),distance_upper_bound=1.5)
            dist=dist.reshape(len(bi),-1);nn=nn.reshape(dist.shape)
            y,x=np.nonzero(np.isfinite(dist)&(dist>.002))
            if not len(y):continue
            aa=ai[nn[y,x]];bb=bi[y];delta=pos[bb]-pos[aa];d=dist[y,x];unit=delta/d[:,None]
            # Open segment; both endpoints are on surfaces. All depth meshes occlude.
            eps=np.minimum(.012,d*.1);origin=pos[aa]+unit*eps[:,None]
            loc,rays,_=collider.ray.intersects_location(origin,unit,multiple_hits=False)
            vis=np.ones(len(aa),bool);vis[rays]=np.linalg.norm(loc-origin[rays],axis=1)>=d[rays]-2*eps[rays]
            link_a.extend(aa[vis]);link_b.extend(bb[vis]);weights.extend(1/(1+(d[vis]/.27)**2))
    radiative=coo_matrix((weights,(link_a,link_b)),shape=(len(pos),len(pos))).tocsr()
    radiative=radiative+radiative.T
    fabric=np.array([objs[i]['flammabilityClass']=='fabric_fast' for i in owner])
    edgeDelay=length/np.where(fabric[col],.035,.015)
    dose=np.zeros(len(pos));fps=12;frames=240
    samples=[];sources=[]
    for frame in range(frames):
        t=frame/fps
        # Relax edges in both directions; no global/Euclidean shortcut within a mesh.
        for _ in range(4):
            np.minimum.at(arrival,row,arrival[col]+edgeDelay)
            np.minimum.at(arrival,col,arrival[row]+edgeDelay)
        age=np.maximum(0,t-arrival);power=np.minimum(1,age*4)*np.exp(-age/12)
        flux=np.minimum(1,radiative@power)
        dose+=flux/fps
        # Early-fire scenario: a preheating phase followed by local, occlusion-gated ignition.
        start=(t>=12.5)&(dose>np.where(fabric,2.2,8.5))&(arrival>t)
        arrival[start]=t
        state=[]
        for slot,(nodes,indices) in zip(slots,face_ids):
            burn=np.zeros(slot['faceCount']);ember=np.zeros_like(burn)
            np.maximum.at(burn,indices,1-np.exp(-age[nodes]/4))
            np.maximum.at(ember,indices,power[nodes])
            state.append(np.column_stack([burn,ember]))
        samples.append(np.rint(255*np.vstack(state)).astype('u1'))
        sources.append(np.rint(power*255).astype('u1'))
    surface=OUT/'surface';surface.mkdir(exist_ok=True)
    for i in [82,86,243]:
        mask=owner==i
        print('mesh',i,'first ignition',arrival[mask].min(),'peak dose',dose[mask].max(),flush=True)
    blob=np.stack(samples).tobytes();(surface/'char-ember.bin').write_bytes(blob)
    idx=0
    for s in slots:s['faceOffset']=idx;idx+=s['faceCount']
    metadata=dict(fps=fps,frames=frames,slots=slots,faces=idx,sha256=hashlib.sha256(blob).hexdigest(),
                  renderSha256=manifest['assets']['render']['sha256'],ignition=ignition.tolist(),
                  encoding='frame, render face, UNORM8 char and ember',radiativeVisibleLinks=len(weights),
                  interpretation='Artistic surface propagation, with accumulated visibility-gated neighbour flux.')
    (surface/'metadata.json').write_text(json.dumps(metadata,indent=2))
    source=np.stack(sources);active=source.max(0)>0
    # Keep the no-source samples out of the solver's voxel kernel.
    np.savez_compressed(surface/'sources.npz',positions=pos[active].astype('f4'),levels=source[:,active],mesh=owner[active])
    print('active bounds',pos[active].min(0),pos[active].max(0),'active slots',
          [(s['mesh'],np.isfinite(arrival[owner==s['mesh']]).sum()) for s in slots if np.any(arrival[owner==s['mesh']]<frames/fps)],flush=True)
if __name__=='__main__':prepare()
