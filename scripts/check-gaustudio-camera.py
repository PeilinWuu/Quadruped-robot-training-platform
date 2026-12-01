"""Analytic two-layer median depth and stereo projection convention checks."""
import json,sys
from pathlib import Path
import numpy as np
import torch
sys.path.insert(0,str(Path('tmp/gaustudio-reference/submodules/gaustudio-diff-gaussian-rasterization').resolve()))
from gaustudio_diff_gaussian_rasterization import GaussianRasterizationSettings,GaussianRasterizer

def t(x):return torch.tensor(x,dtype=torch.float32,device='cuda')
p=np.zeros((4,4));p[0,0]=80/64;p[1,1]=80/48;p[2,2]=20/19.97;p[2,3]=-.6/19.97;p[3,2]=1
settings=GaussianRasterizationSettings(48,64,.8,.6,t([0,0,0]),1.,t(np.eye(4)),t(p.T),0,t([0,0,0]),False,False)
results=[]
with torch.no_grad():
    for opacity,expected in [(.8,2.),(.2,4.)]:
        result=GaussianRasterizer(settings)(means3D=t([[0,0,2],[0,0,4]]),means2D=t([[0,0,0],[0,0,0]]),
            opacities=t([[opacity],[.95]]),colors_precomp=t([[1,1,1],[1,1,1]]),scales=t([[.2,.2,.2],[.4,.4,.4]]),rotations=t([[1,0,0,0],[1,0,0,0]]))
        median=float(result[3][0,24,32]);alpha=float(result[4][0,24,32]);assert abs(median-expected)<1e-5 and alpha>.5
        results.append(dict(front_opacity=opacity,expected=expected,actual=median,alpha=alpha))
    centres=[]
    for shift in [0,.12]:
        result=GaussianRasterizer(settings)(means3D=t([[.4-shift,.3,2]]),means2D=t([[0,0,0]]),opacities=t([[.95]]),
            colors_precomp=t([[1,1,1]]),scales=t([[.1,.1,.1]]),rotations=t([[1,0,0,0]]))
        a=result[4][0].cpu().numpy();yy,xx=np.mgrid[:48,:64];centres.append([float((xx*a).sum()/a.sum()),float((yy*a).sum()/a.sum())])
    measured=centres[0][0]-centres[1][0];assert abs(measured-40*.12/2)<.05
    assert abs(centres[0][1]-29.5)<.05
report=dict(median_checks=results,stereo_disparity_expected=2.4,stereo_disparity_measured=measured,camera_axes='positive X right, positive Y down, positive Z forward')
Path('tmp/gs-mesh-validation/office_01-v4/camera-check.json').write_text(json.dumps(report,indent=2))
print(report)
