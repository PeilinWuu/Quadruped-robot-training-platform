"""GS2Mesh-style DLNR stereo inference using native PLY RGB; no GS retraining.

Uses official DLNR weights and GS2Mesh's 10-iteration, bidirectional inference.
Occlusion mask matches upstream 3-pixel check. Depth range .15..12 is our
matched experiment setting, not upstream's scene-radius-relative truncation.
"""
import argparse,hashlib,json,shutil,sys,time
from pathlib import Path
from argparse import Namespace
import numpy as np
import torch
from PIL import Image

ROOT=Path('tmp/gs-mesh-validation/office_01-v4').resolve()
sys.path[:0]=[str(ROOT/'python-deps'),str(Path('tmp/dlnr-reference').resolve())]
from core.dlnr import DLNR
from core.utils.utils import InputPadder


@torch.no_grad()
def main():
    p=argparse.ArgumentParser();p.add_argument('--limit',type=int);a=p.parse_args()
    source=ROOT/'stereo-pairs';out=ROOT/'stereo-dlnr';(out/'depth').mkdir(parents=True,exist_ok=True);(out/'disparity').mkdir(exist_ok=True)
    shutil.copytree(source/'rgb',out/'rgb',dirs_exist_ok=True)
    args=Namespace(corr_implementation='reg',corr_levels=4,corr_radius=4,dataset='things',hidden_dims=[128,128,128],
        mixed_precision=True,n_downsample=2,n_gru_layers=3,shared_backbone=False,slow_fast_gru=False)
    model=DLNR(args).cuda().eval();weights=ROOT/'weights/DLNR_Middlebury.pth'
    state=torch.load(weights,map_location='cpu',weights_only=True)
    model.load_state_dict({k.removeprefix('module.'):v for k,v in state.items()},strict=True)
    manifest=json.loads((source/'manifest.json').read_text());records=[]
    for frame in manifest['frames']:
        if frame['split']!='fusion':continue
        if a.limit and len(records)>=a.limit:continue
        started=time.perf_counter()
        def load(name):return torch.from_numpy(np.array(Image.open(source/'rgb'/name).convert('RGB'))).permute(2,0,1).float()[None].cuda()
        left=load(frame['id']+'.png');right=load(frame['id']+'-right.png');padder=InputPadder(left.shape,divis_by=32)
        left,right=padder.pad(left,right)
        _,flow=model(left,right,iters=10,test_mode=True)
        dl=-padder.unpad(flow).squeeze().float().cpu().numpy()
        _,flow=model(torch.flip(right,[3]),torch.flip(left,[3]),iters=10,test_mode=True)
        dr=-padder.unpad(torch.flip(flow,[3])).squeeze().float().cpu().numpy()
        h,w=dl.shape;yy,xx=np.mgrid[:h,:w];projected=(xx-dl).astype(np.int32);clipped=np.clip(projected,0,w-1)
        returned=np.clip(clipped+dr[yy,clipped],0,w-1)
        consistent=(np.abs(xx-returned)<=3)&(projected>=0)&(projected<w)
        projection=np.array(frame['projection']).reshape(4,4,order='F');fx=projection[0,0]*w/2
        depth=fx*frame['baseline']/np.maximum(dl,1e-6)
        valid=consistent&np.isfinite(depth)&(dl>0)&(depth>=.15)&(depth<=12)
        frame['file']='depth/'+frame['id']+'.f32';np.where(valid,depth,0).astype('<f4').tofile(out/frame['file'])
        np.savez_compressed(out/'disparity'/(frame['id']+'.npz'),left=dl,right=dr,valid=valid,depth_unmasked=depth)
        records.append(dict(id=frame['id'],valid=int(valid.sum()),valid_fraction=float(valid.mean()),median_depth=float(np.median(depth[valid])) if valid.any() else None,seconds=time.perf_counter()-started))
        print(records[-1],flush=True)
        manifest['inference']=records
        (out/'manifest.partial.json').write_text(json.dumps(manifest,indent=2),encoding='utf-8')
    manifest['frames']=[f for f in manifest['frames'] if f['split']=='validation' or f['id'] in {r['id'] for r in records}]
    manifest.update(depthDefinition='DLNR_Middlebury stereo depth fx * 0.12m / disparity, bidirectional 3px mask; validation preserved original GS depth',
        engine='GS2Mesh-style DLNR inference with native 3DGS RGB adapter',weights_sha256=hashlib.sha256(weights.read_bytes()).hexdigest(),
        adapter_note=__doc__,inference=records)
    (out/'manifest.json').write_text(json.dumps(manifest,indent=2),encoding='utf-8')


if __name__=='__main__':main()
