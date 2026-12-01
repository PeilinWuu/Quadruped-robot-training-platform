"""Existing-asset adapters: native RGB stereo pairs and GauStudio median depth.

GauStudio renderer is upstream; fusion uses our matched Open3D settings, NOT
the upstream VDBFusion pipeline. GS2Mesh stereo inference is a separate script.
"""
import argparse,hashlib,json,shutil,sys
from pathlib import Path
import numpy as np
import torch
from plyfile import PlyData
from PIL import Image

ROOT=Path('tmp/gs-mesh-validation/office_01-v4').resolve()
TRANSFORM=np.eye(4);TRANSFORM[:3,:3]=[[1,0,0],[0,0,1],[0,-1,0]]
def tensor(a):return torch.as_tensor(np.asarray(a).copy(),dtype=torch.float32,device='cuda').contiguous()


def world_pose(position,target):
    pos=np.array(position);back=pos-np.array(target);back/=np.linalg.norm(back)
    right=np.cross([0,1,0],back);right/=np.linalg.norm(right);up=np.cross(back,right)
    world=np.eye(4);world[:3,:3]=np.stack([right,up,back],axis=1);world[:3,3]=pos
    return world


@torch.no_grad()
def main():
    parser=argparse.ArgumentParser();parser.add_argument('--mode',choices=['stereo','median'],required=True)
    parser.add_argument('--cameras',type=Path);parser.add_argument('--output',type=Path);args=parser.parse_args()
    if args.mode=='median':
        sys.path.insert(0,str(Path('tmp/gaustudio-reference/submodules/gaustudio-diff-gaussian-rasterization').resolve()))
        from gaustudio_diff_gaussian_rasterization import GaussianRasterizationSettings,GaussianRasterizer
    else:
        from diff_gaussian_rasterization import GaussianRasterizationSettings,GaussianRasterizer
    source=(args.cameras or Path('tmp/gs-mesh-validation/office_01-v3/targeted')).resolve()
    manifest=json.loads((source/'manifest.json').read_text(encoding='utf-8'))
    skipped=set(json.loads((source/'report.json').read_text())['skipped_views']) if (source/'report.json').exists() else set()
    asset=Path('D:/interiorgs_data/office_01/3dgs_explicit.ply')
    v=PlyData.read(str(asset))['vertex'].data
    xyz=tensor(np.stack([v[k] for k in ['x','y','z']],1))
    scales=torch.exp(tensor(np.stack([v[f'scale_{i}'] for i in range(3)],1)))
    rotations=torch.nn.functional.normalize(tensor(np.stack([v[f'rot_{i}'] for i in range(4)],1)),dim=1)
    opacity=torch.sigmoid(tensor(v['opacity'][:,None]))
    dc=np.stack([v[f'f_dc_{i}'] for i in range(3)],1)[:,:,None]
    rest=np.stack([v[f'f_rest_{i}'] for i in range(45)],1).reshape(-1,3,15)
    sh=tensor(np.concatenate([dc,rest],2).transpose(0,2,1))
    def render(frame,shift=0):
        world=np.array(frame['cameraWorld']).reshape(4,4,order='F').copy();world[:3,3]+=world[:3,0]*shift
        c=world@np.diag([1,-1,-1,1]);view=np.linalg.inv(c)@TRANSFORM
        p=np.array(frame['projection']).reshape(4,4,order='F');w,h=frame['width'],frame['height']
        projection=np.zeros((4,4));projection[0,0]=p[0,0];projection[1,1]=p[1,1]
        projection[2,2]=20/(20-.03);projection[2,3]=-20*.03/(20-.03);projection[3,2]=1
        settings=GaussianRasterizationSettings(image_height=h,image_width=w,tanfovx=1/p[0,0],tanfovy=1/p[1,1],
            bg=torch.zeros(3,device='cuda'),scale_modifier=1.,viewmatrix=tensor(view.T),projmatrix=tensor((projection@view).T),
            sh_degree=3,campos=tensor(np.linalg.inv(view)[:3,3]),prefiltered=False,debug=False)
        return GaussianRasterizer(settings)(means3D=xyz,means2D=torch.zeros_like(xyz),opacities=opacity,shs=sh,scales=scales,rotations=rotations)
    out=args.output.resolve() if args.output else ROOT/('stereo-pairs' if args.mode=='stereo' else 'gaustudio-median')
    (out/'rgb').mkdir(parents=True,exist_ok=True);(out/'depth').mkdir(exist_ok=True)
    for f in manifest['frames']:
        f['file']=str((source/f['file']).resolve())
        if f['split']=='validation':shutil.copyfile(source/'rgb'/(f['id']+'.png'),out/'rgb'/(f['id']+'.png'))
    if args.mode=='stereo':
        template=manifest['frames'][0];frames=[]
        for name,pos,target in [('floor',[4.15,1.1,3.25],[4.17,0,3.3]),('legs',[5.73,.4,3.39],[2.92,.25,3.39]),('door',[.69,1.1,5.1],[.69,.5,6.4])]:
            for i,(dx,dy,dz) in enumerate([(-.25,0,0),(0,0,0),(.25,0,0),(0,.2,-.2),(0,-.15,.2),(.2,0,.2)]):
                position=np.array(pos)+[dx,dy,dz];world=world_pose(position,target)
                frames.append(dict(template,id=f'{name}_{i}',name=f'{name}_{i}',group=name,split='fusion',position=position.tolist(),target=target,
                    cameraWorld=world.reshape(-1,order='F').tolist(),baseline=.12,file='',width=640,height=480))
        manifest['frames']=frames+[f for f in manifest['frames'] if f['split']=='validation']
    stats=[]
    for frame in manifest['frames']:
        if frame['split']!='fusion' or frame['id'] in skipped:continue
        result=render(frame);rgb=result[0].clamp(0,1).permute(1,2,0).cpu().numpy()
        Image.fromarray(np.rint(rgb*255).astype(np.uint8)).save(out/'rgb'/(frame['id']+'.png'))
        if args.mode=='stereo':
            right=render(frame,frame['baseline'])[0].clamp(0,1).permute(1,2,0).cpu().numpy()
            Image.fromarray(np.rint(right*255).astype(np.uint8)).save(out/'rgb'/(frame['id']+'-right.png'))
        else:
            d=result[3][0].cpu().numpy();a=result[4][0].cpu().numpy()
            valid=(a>=.5)&np.isfinite(d)&(d>=.15)&(d<=12)
            frame['file']='depth/'+frame['id']+'.f32';np.where(valid,d,0).astype('<f4').tofile(out/frame['file'])
            stats.append(dict(id=frame['id'],valid=int(valid.sum())))
        if args.mode=='stereo' or len(stats)%48==0:print('Rendered',frame['id'],len(stats),flush=True)
    if args.mode=='median':manifest['frames']=[f for f in manifest['frames'] if f['id'] not in skipped]
    manifest.update(asset=str(asset),assetSha256=hashlib.sha256(asset.read_bytes()).hexdigest(),engine='native 3DGS RGB adapter' if args.mode=='stereo' else 'upstream GauStudio CUDA median renderer',
        depthDefinition='pending DLNR stereo' if args.mode=='stereo' else 'camera-Z at accumulated opacity 0.5 crossing; validation preserved PlayCanvas depth',alphaClip=None,
        adapter_note=__doc__,render_stats=stats)
    (out/'manifest.json').write_text(json.dumps(manifest,indent=2),encoding='utf-8')
    print('Saved',out,flush=True)


if __name__=='__main__':main()
