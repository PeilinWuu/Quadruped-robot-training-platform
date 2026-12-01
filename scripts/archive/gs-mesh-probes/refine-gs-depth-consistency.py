"""Reject contradicted depth, retaining occluded/unknown observations.

Full-resolution reprojection against nearby, spatially distinct fusion cameras.
Held-out validation frames never vote. This is binary confidence gating, not a
continuous-weight TSDF or an independent physical geometry measurement.
"""
import argparse
import json
import runpy
import shutil
from pathlib import Path

import numpy as np

F=runpy.run_path(str(Path(__file__).with_name('fuse-gs-mesh-depth.py')))


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--input',type=Path,default=Path('tmp/gs-mesh-validation/office_01-v2/coverage-preserve'))
    p.add_argument('--output',type=Path,default=Path('tmp/gs-mesh-validation/office_01-v3/consistent'))
    p.add_argument('--neighbors',type=int,default=18)
    args=p.parse_args();root=args.output.resolve();(root/'depth').mkdir(parents=True,exist_ok=True);(root/'rgb').mkdir(exist_ok=True)
    manifest=json.loads((args.input/'manifest.json').read_text(encoding='utf-8'))
    skipped=set(json.loads((args.input/'report.json').read_text())['skipped_views'])
    views=[]
    for f in manifest['frames']:
        f['file']=str((args.input/f['file']).resolve())
        if f['split']=='validation':
            shutil.copyfile(args.input/'rgb'/(f['id']+'.png'),root/'rgb'/(f['id']+'.png'))
        elif f['id'] not in skipped:
            k,c=F['calibration'](f)
            views.append((f,F['filter_depth'](F['read_depth'](args.input,f),12),k,c,np.linalg.inv(c)))
    centers=np.array([v[3][:3,3] for v in views]);counts=[]
    for index,(frame,depth,k,c,inv) in enumerate(views):
        h,w=depth.shape;yy,xx=np.mgrid[:h,:w]
        local=np.stack([(xx-k[0,2])/k[0,0]*depth,(yy-k[1,2])/k[1,1]*depth,depth],axis=-1).astype(np.float32)
        valid=depth>.15;locations=np.flatnonzero(valid);world=local.reshape(-1,3)[locations]@c[:3,:3].T+c[:3,3]
        distance=np.linalg.norm(centers-centers[index],axis=1)
        # Distinct translation avoids duplicate orientation-only votes at one camera.
        chosen=[];used=[]
        for j in np.argsort(distance):
            if distance[j]<.25 or distance[j]>4:continue
            if any(np.linalg.norm(centers[j]-pos)<.2 for pos in used):continue
            # Prefer the orientation that sees this source view's representative point.
            point=np.median(world,axis=0) if not used else representative
            representative=point
            same=np.flatnonzero(np.linalg.norm(centers-centers[j],axis=1)<.05)
            scores=[]
            for other in same:
                q=point@views[other][4][:3,:3].T+views[other][4][:3,3]
                scores.append(q[2]/max(np.linalg.norm(q),1e-8))
            best=int(same[np.argmax(scores)])
            chosen.append(best);used.append(centers[j])
            if len(chosen)>=args.neighbors:break
        support=np.zeros(len(world),np.uint8);conflict=np.zeros(len(world),np.uint8)
        for j in chosen:
            _,other,ok,_,oi=views[j];oh,ow=other.shape
            q=world@oi[:3,:3].T+oi[:3,3];z=q[:,2];front=z>.15
            u=np.rint(q[:,0]/np.maximum(z,.001)*ok[0,0]+ok[0,2]).astype(np.int32)
            v=np.rint(q[:,1]/np.maximum(z,.001)*ok[1,1]+ok[1,2]).astype(np.int32)
            inside=front&(u>=0)&(u<ow)&(v>=0)&(v<oh);ids=np.flatnonzero(inside)
            observed=other[v[ids],u[ids]];valid_other=observed>.15
            delta=observed-z[ids];tolerance=.06+.01*z[ids]
            support[ids]+=valid_other&(np.abs(delta)<=tolerance)
            # Observed nearer => occluded, not evidence against the source point.
            conflict[ids]+=valid_other&(delta>tolerance)
        strong=(conflict>=3)&(conflict>2*support)
        dx=np.zeros_like(local);dy=np.zeros_like(local)
        dx[:,1:-1]=local[:,2:]-local[:,:-2];dy[1:-1]=local[2:]-local[:-2]
        normals=np.cross(dx,dy);norm=np.linalg.norm(normals,axis=-1)
        cosine=np.abs(np.sum(normals*local,axis=-1))/np.maximum(norm*np.linalg.norm(local,axis=-1),1e-8)
        grazing=cosine.reshape(-1)[locations]<.2
        normal_reject=(conflict>=2)&(conflict>2*support)&grazing
        reject=strong|normal_reject
        refined=depth.copy();refined.reshape(-1)[locations[reject]]=0
        frame['file']='depth/'+frame['id']+'.f32';refined.astype('<f4').tofile(root/frame['file'])
        counts.append(dict(id=frame['id'],valid=len(locations),supported_2=int((support>=2).sum()),
                           rejected=int(reject.sum()),normal_extra=int((normal_reject&~strong).sum()),neighbors=chosen))
        if index%24==0:print(f'Filtered {index+1}/{len(views)}; rejected {reject.mean():.1%}',flush=True)
    manifest['preprocessing']=dict(method=__doc__,tolerance='0.06 + 0.01 * projected camera Z',views=counts)
    (root/'manifest.json').write_text(json.dumps(manifest,indent=2),encoding='utf-8')
    print('Saved',root,'rejected',sum(v['rejected'] for v in counts),'of',sum(v['valid'] for v in counts),flush=True)


if __name__=='__main__':main()
