"""Energy-bounded, visibility-aware reduced heat exchange between scene patches.

An isotropic three-point plume represents flame radiation, not CFD radiation.
Fractions not received by a supported patch escape; they are never renormalized up.
"""
import json
from pathlib import Path
import numpy as np
from scipy.spatial import cKDTree
from scipy.sparse import coo_matrix,save_npz,load_npz
import trimesh
from scene_visibility import Visibility

def visible_segments(mesh,origins,targets):
    if isinstance(mesh,Visibility):return mesh.visible(origins,targets)
    delta=targets-origins;length=np.linalg.norm(delta,axis=1)
    direction=delta/np.maximum(length[:,None],1e-12)
    visible=np.ones(len(length),bool)
    for start in range(0,len(length),256):
        stop=min(start+256,len(length))
        locations,rays,_=mesh.ray.intersects_location(origins[start:stop],direction[start:stop],multiple_hits=False)
        if len(rays):
            distance=np.linalg.norm(locations-origins[start:stop][rays],axis=1)
            blocked=distance<length[start:stop][rays]-.008
            visible[start+rays[blocked]]=False
    return visible

def budget_columns(matrix,limit):
    sums=np.asarray(matrix.sum(axis=0)).ravel()
    return matrix.multiply(np.minimum(1,limit/np.maximum(sums,1e-20))[None,:]).tocsr()

def build(config,root):
    root=Path(root);s=np.load(root/'surfaces.npz')
    p,n,area,owners=s['position'],s['normal'],s['area'],s['owner'];N=len(p)
    tree=cKDTree(p)
    _,neighbors=tree.query(p,k=min(config['maxNeighbors'],N))
    # Include each object's nearest receivers so own-surface density cannot hide
    # neighboring furniture behind a global KNN cutoff.
    extra=[]
    for obj in np.unique(owners):
        inds=np.flatnonzero(owners==obj)
        _,near=cKDTree(p[inds]).query(p,k=min(12,len(inds)))
        extra.append(inds[near])
    neighbor=np.concatenate([neighbors,*extra],axis=1)
    send=np.repeat(np.arange(N),neighbor.shape[1]);receive=neighbor.ravel()
    pairs=np.unique(np.column_stack([send,receive]),axis=0)
    send,receive=pairs.T
    distance=np.linalg.norm(p[receive]-p[send],axis=1)
    good=(distance<config['heatRadius'])&(send!=receive)
    send,receive=send[good],receive[good]
    mesh=Visibility(trimesh.load(root/'occluders.ply',process=False).triangles)
    rows=[];cols=[];rad=[];conv=[];total=blocked=0
    for height,weight in zip(config['plumeOffsets'],config['plumeWeights']):
        anchors=p+n*.012
        plumeReachable=visible_segments(mesh,anchors,anchors+np.array([0,height,0]))
        origin=p[send]+n[send]*.012+np.array([0,height,0])
        target=p[receive]+n[receive]*.012
        delta=origin-target;r2=np.sum(delta*delta,axis=1)
        cosine=np.maximum(0,np.sum(n[receive]*delta,axis=1)/np.sqrt(r2))
        raw=weight*area[receive]*cosine/(4*np.pi*np.maximum(r2,.025**2))
        selected=raw>1e-5
        sr,rc=send[selected],receive[selected];raw=raw[selected]
        visibility=visible_segments(mesh,origin[selected],target[selected]) & plumeReachable[sr]
        total+=len(raw);blocked+=int((~visibility).sum())
        # Convective plume envelope: only above emitter, weakens radially, masked
        # by the same line-of-sight test and bounded separately by emitter budget.
        offset=p[rc]-p[sr];vertical=offset[:,1]
        radial=np.linalg.norm(offset[:,[0,2]],axis=1)
        envelope=np.exp(-radial**2/(.07+.20*np.maximum(vertical,0))**2)*((vertical>0)&(vertical<1.2))
        rows.extend(rc[visibility]);cols.extend(sr[visibility])
        rad.extend(raw[visibility]*config['radiationFraction'])
        conv.extend((weight*area[rc]/.03*envelope)[visibility])
        print(json.dumps(dict(plumeHeight=height,rays=len(raw),blocked=int((~visibility).sum()))),flush=True)
    rad=budget_columns(coo_matrix((rad,(rows,cols)),shape=(N,N)).tocsr(),config['radiationFraction'])
    conv=budget_columns(coo_matrix((conv,(rows,cols)),shape=(N,N)).tocsr(),config['plumeReturnFraction'])
    matrix=rad+conv
    # Local flame-to-own-solid transfer is separately budgeted; no neighboring
    # source is created by this term.
    matrix+=coo_matrix((np.full(N,config['localReturnFraction']),(np.arange(N),np.arange(N))),shape=(N,N)).tocsr()
    save_npz(root/'heat.npz',matrix);save_npz(root/'radiation.npz',rad);save_npz(root/'plume.npz',conv)
    report=dict(rays=total,blocked=blocked,nonzeros=matrix.nnz,
        maxReturnedFraction=float(np.asarray(matrix.sum(axis=0)).max()),
        maxRadiativeFraction=float(np.asarray(rad.sum(axis=0)).max()),
        maxPlumeFraction=float(np.asarray(conv.sum(axis=0)).max()),
        formulation='Receiver projected area / 4 pi r²; three raised emitting samples, triangle visibility; separately bounded local/plume/radiative budgets. Receiver KNN truncation loses energy rather than renormalizing it.')
    (root/'heat.json').write_text(json.dumps(report,indent=2));print(json.dumps(report),flush=True)

if __name__=='__main__':
    build(json.loads(Path(__file__).with_name('scene_fire_config.json').read_text()),'D:/interiorgs_data/houdini-gs/scene-fire')
