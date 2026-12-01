"""Coherent surface source patches, with per-object visual source budgets.

Art direction of existing burning surfaces, not a new combustion/heat solver.
Run with hython; the original material timeline and sources are read-only.
"""
import argparse
import copy
from pathlib import Path
import json
import numpy as np
import hou
from chair_material_study import write, sha


def coherent_noise(position, seconds, scale, period, seed):
    """Smooth value noise; deterministic in space and continuous in time."""
    q=np.column_stack((position/scale,np.full(len(position),seconds/period)))
    base=np.floor(q).astype(np.int64);f=q-base;f=f*f*f*(f*(f*6-15)+10)
    value=np.zeros(len(position))
    for bits in np.ndindex(2,2,2,2):
        b=np.array(bits);cell=base+b
        h=np.full(len(position),seed,dtype=np.uint64)
        for k,prime in enumerate([73856093,19349663,83492791,49979687]):
            h^=cell[:,k].astype(np.uint64)*np.uint64(prime)
        h=(h^(h>>np.uint64(16)))*np.uint64(2246822519)
        h=(h^(h>>np.uint64(13)))*np.uint64(3266489917)
        h^=h>>np.uint64(16)
        value+=(h&np.uint64(0xffffffff)).astype(float)/4294967295*np.prod(np.where(b,f,1-f),axis=1)
    return value


def budgeted(values,target,cap):
    if target<=0:return np.zeros_like(values)
    if cap is None:return values*(target/values.sum())
    # Water filling preserves the original source sum without exceeding its cap.
    assert target<=cap*len(values)+1e-5 and (values>0).all()
    lower=0.;upper=max(1.,target/values.sum())
    while np.minimum(values*upper,cap).sum()<target-1e-8:upper*=2
    for _ in range(40):
        mid=(lower+upper)/2
        if np.minimum(values*mid,cap).sum()<target:lower=mid
        else:upper=mid
    return np.minimum(values*((lower+upper)/2),cap)


def run(root,frames):
    a=np.load(root/'material-states.npz');s=np.load(root/'solid.npz')
    pos=s['position'];normal=s['normal'];patch=s['materialPatch'];owner=s['owner']
    owners=np.unique(owner);counts=np.bincount(patch,minlength=len(a['area']))
    area=a['area'][patch]/counts[patch];dx=.0125
    lo=np.floor((pos.min(0)-.07)/dx)*dx
    dims=np.ceil((pos.max(0)+.07-lo)/dx).astype(int);hi=lo+dims*dx
    rows=[];cols=[];weights=[]
    for offset in [-.018,.018]:
        q=(pos+normal*offset-lo)/dx-.5;b=np.floor(q).astype(int);frac=q-b
        for bits in np.ndindex(2,2,2):
            d=np.array(bits);ix=b+d;assert ((ix>=0)&(ix<dims)).all()
            rows.extend((ix[:,2]*dims[1]+ix[:,1])*dims[0]+ix[:,0])
            cols.extend(np.arange(len(pos)))
            weights.extend(np.prod(np.where(d,frac,1-frac),axis=1)*.5*area/dx**2)
    rows=np.array(rows);cols=np.array(cols);weights=np.array(weights)
    raster=lambda v:np.bincount(rows,weights=weights*v[cols],minlength=int(np.prod(dims)))
    coverage=np.array([raster((owner==o).astype(float)) for o in owners])
    assert not np.any((coverage>0).sum(0)>1),'Object source footprints overlap'
    voxel_owner=owners[np.argmax(coverage,axis=0)]
    manifest=copy.deepcopy(json.loads((root/'source_manifest.json').read_text()))
    if not 1<=frames<=manifest['frames']:raise ValueError('Invalid frame count')
    dest=root/'sources-patches';dest.mkdir(exist_ok=True)
    records=[];worst=0.;first_positions=pos-pos.min(0)
    previous=None;variation=[]
    for f in range(frames):
        old=manifest['rows'][f];i=old['solidIndex'];fields=a['states'][i,patch]
        active=(a['firstIgnition'][patch]>=0)&(old['modelTime']>=a['firstIgnition'][patch])
        hrr=fields[:,5]*active
        n=.8*coherent_noise(first_positions,f/24,.15,.65,71231)+.2*coherent_noise(first_positions,f/24,.065,.32,9173)
        # A smooth threshold forms gaps and local roots, without per-frame flicker.
        v=np.clip((n-.30)/.38,0,1);v=v*v*(3-2*v);mod=.002+v**4*4
        changed=hrr*mod
        for o in owners:
            keep=owner==o;target=float(hrr[keep]@area[keep]);total=float(changed[keep]@area[keep])
            if total>0:changed[keep]*=target/total
            assert abs(changed[keep]@area[keep]-target)<=max(1e-7,target*1e-9)
        multiplier=np.divide(changed,hrr,out=np.ones_like(changed),where=hrr>0)
        energy=raster(changed/200000.)
        candidate={'fuel':energy,'temperature':energy*1.2,'density':raster(fields[:,10]/.004*active*multiplier)}
        g=hou.Geometry();g.loadFromFile(str(root/f'sources/source.{f+1:04d}.bgeo.sc'))
        prims={p.attribValue('name'):p for p in g.prims()}
        sums={}
        for name,cap in [('fuel',.85),('temperature',.8),('density',None)]:
            before=np.frombuffer(prims[name].allVoxelsAsString(),np.float32).copy()
            out=np.zeros_like(before)
            for o in owners:
                keep=(voxel_owner==o)&(before>0);target=float(before[keep].sum(dtype=np.float64))
                if target>0:
                    out[keep]=budgeted(np.maximum(candidate[name][keep],1e-20),target,cap)
                    error=abs(out[keep].sum(dtype=np.float64)-target)/target;worst=max(worst,error)
                    assert error<1e-6
                sums[f'{o}:{name}']=target
            assert np.isfinite(out).all() and not np.any(out[before==0])
            prims[name].setAllVoxelsFromString(out.tobytes())
            if name=='fuel':fuel=out
        fresh=np.clip(fuel/.012,0,1);fresh=.8*fresh*fresh*(3-2*fresh)
        prims['fuel_mask'].setAllVoxelsFromString(fresh.astype('f4').tobytes())
        g.saveToFile(str(dest/f'source.{f+1:04d}.bgeo.sc'))
        if previous is not None:variation.append(float(np.abs(mod-previous).mean()))
        previous=mod
        record=copy.deepcopy(old);record['sourceSum']=float(fuel.sum())
        record['patchBudgets']=sums;records.append(record)
        if f%24==0:print('PATCH SOURCES',f+1,flush=True)
    manifest.update(source=str(dest),frames=frames,rows=records,
        surfacePatches=dict(schema='coherent-surface-patches-v1',implementationSha256=sha(Path(__file__)),
            originalManifestSha256=sha(root/'source_manifest.json'),scalesM=[.15,.065],periodsS=[.65,.32],
            seeds=[71231,9173],maxSourceBudgetRelativeError=worst,maxMeanWeightFrameDelta=max(variation,default=0),
            rules='Only existing active GS-supported surface footprint. Per-object surface HRR proxy and capped fuel/temperature/density sums preserved each frame. Fresh mask follows local source. No physical gas-energy conservation claim.'))
    write(root/'source_manifest-patches.json',manifest)
    print('PATCHES VERIFIED',frames,'budget relative error',worst,flush=True)


if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--case-directory',type=Path,default=Path('D:/interiorgs_data/houdini-gs/chair-table-front-v1/spread'))
    p.add_argument('--frames',type=int,default=289);args=p.parse_args();run(args.case_directory.resolve(),args.frames)
