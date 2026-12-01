"""Isolated native-Ply expected-depth experiment; production GS renderer is unchanged.

Accumulate colours [camera Z, Z squared, 1] using the installed original 3DGS
rasterizer. Divide the first channel by accumulated alpha. This is a different
renderer and the uncompressed source asset, so not a depth-definition-only ablation.
"""
import argparse
import hashlib
import json
import shutil
import time
from pathlib import Path

import numpy as np
import torch
from plyfile import PlyData
from diff_gaussian_rasterization import GaussianRasterizationSettings, GaussianRasterizer


def tensor(array):
    return torch.as_tensor(np.asarray(array).copy(), dtype=torch.float32, device='cuda').contiguous()


def render(xyz, scales, rotations, opacity, view, width, height, fx, fy):
    near, far = .03, 20.
    projection = np.zeros((4,4), dtype=np.float32)
    projection[0,0], projection[1,1] = 2*fx/width, 2*fy/height
    projection[2,2], projection[2,3], projection[3,2] = far/(far-near), -far*near/(far-near), 1
    camera_z = xyz @ tensor(view[2,:3]) + float(view[2,3])
    colours = torch.stack([camera_z, camera_z.square(), torch.ones_like(camera_z)], dim=1)
    settings = GaussianRasterizationSettings(image_height=height, image_width=width,
        tanfovx=width/(2*fx), tanfovy=height/(2*fy), bg=torch.zeros(3,device='cuda'),
        scale_modifier=1., viewmatrix=tensor(view.T), projmatrix=tensor((projection@view).T),
        sh_degree=0, campos=tensor(np.linalg.inv(view)[:3,3]), prefiltered=False, debug=False)
    image, radii = GaussianRasterizer(settings)(means3D=xyz, means2D=torch.zeros_like(xyz),
        opacities=opacity, colors_precomp=colours, scales=scales, rotations=rotations)
    image = image.cpu().numpy()
    alpha = image[2]
    depth = image[0]/np.maximum(alpha,1e-8)
    std = np.sqrt(np.maximum(image[1]/np.maximum(alpha,1e-8)-depth**2,0))
    return depth, alpha, std


@torch.no_grad()
def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--cameras', type=Path, default=Path('tmp/gs-mesh-validation/office_01-v2/coverage'))
    parser.add_argument('--output', type=Path, default=Path('tmp/gs-mesh-validation/office_01-v2/expected-depth'))
    parser.add_argument('--asset', type=Path, default=Path('D:/interiorgs_data/office_01/3dgs_explicit.ply'))
    args = parser.parse_args()
    root=args.output.resolve();(root/'depth').mkdir(parents=True,exist_ok=True);(root/'rgb').mkdir(exist_ok=True)
    # Analytic centre depth and positive camera-X / screen-X convention.
    test_d,test_a,_ = render(tensor([[0,0,2]]),tensor([[.1,.1,.1]]),tensor([[1,0,0,0]]),tensor([[.95]]),np.eye(4),64,48,40,40)
    assert test_a[24,32]>.7 and abs(float(test_d[24,32])-2)<1e-5
    _, shifted, _=render(tensor([[.4,.3,2]]),tensor([[.1,.1,.1]]),tensor([[1,0,0,0]]),tensor([[.95]]),np.eye(4),64,48,40,40)
    yy,xx=np.unravel_index(shifted.argmax(),shifted.shape)
    assert abs(xx-39.5)<=1 and abs(yy-29.5)<=1, (xx,yy)
    print('Synthetic depth and screen-axis checks passed',flush=True)
    vertices=PlyData.read(str(args.asset))['vertex'].data
    xyz=tensor(np.stack([vertices[k] for k in ['x','y','z']],axis=1))
    scales=torch.exp(tensor(np.stack([vertices[f'scale_{i}'] for i in range(3)],axis=1)))
    rotations=torch.nn.functional.normalize(tensor(np.stack([vertices[f'rot_{i}'] for i in range(4)],axis=1)),dim=1)
    opacity=torch.sigmoid(tensor(vertices['opacity'][:,None]))
    manifest=json.loads((args.cameras/'manifest.json').read_text(encoding='utf-8'))
    manifest.update(asset=str(args.asset.resolve()),assetSha256=hashlib.sha256(args.asset.read_bytes()).hexdigest(),
        depthDefinition='fusion: alpha-normalized expected camera-Z from native PLY / original 3DGS CUDA; validation: preserved original PlayCanvas picking depth',
        engine='installed diff_gaussian_rasterization CUDA',alphaClip=None,accumulated_alpha_min=.7,
        note='Changes both depth definition and renderer/source encoding. Original held-out picking depths remain evaluation references.')
    # source (x,y,z) -> viewer (x,z,-y), then OpenCV camera convention.
    transform=np.eye(4);transform[:3,:3]=[[1,0,0],[0,0,1],[0,-1,0]]
    counts=[];started=time.perf_counter()
    for i,frame in enumerate(manifest['frames']):
        if frame['split']=='validation':
            shutil.copyfile(args.cameras/'rgb'/(frame['id']+'.png'),root/'rgb'/(frame['id']+'.png'))
            continue
        world=np.array(frame['cameraWorld']).reshape(4,4,order='F')@np.diag([1,-1,-1,1])
        view=np.linalg.inv(world)@transform
        p=np.array(frame['projection']).reshape(4,4,order='F');w,h=frame['width'],frame['height']
        d,a,std=render(xyz,scales,rotations,opacity,view,w,h,p[0,0]*w/2,p[1,1]*h/2)
        valid=(a>=.7)&np.isfinite(d)&(d>=.15)&(d<=12)
        d=np.where(valid,d,0).astype('<f4')
        frame['file']='depth/'+frame['id']+'.f32';d.tofile(root/frame['file'])
        counts.append(dict(id=frame['id'],valid=int(valid.sum()),median_std=float(np.median(std[valid])) if valid.any() else None))
        if len(counts)%32==0:print(f'Rendered {len(counts)} fusion views',flush=True)
    manifest['expected_depth_probe']=counts
    manifest['render_seconds']=time.perf_counter()-started
    (root/'manifest.json').write_text(json.dumps(manifest,indent=2),encoding='utf-8')
    print('Saved',root,flush=True)


if __name__=='__main__':main()
