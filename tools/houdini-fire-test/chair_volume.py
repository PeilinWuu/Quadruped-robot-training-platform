"""Isolated linear emission/absorption integration for the chair experiment."""
import torch
from rendering.volume_utils import interp_data
from simulation.color_mapping import TemperatureToRGB

def srgb_decode(x):
    x=x.clamp_min(0)
    return torch.where(x<=.04045,x/12.92,((x+.055)/1.055)**2.4)

class LinearColor(TemperatureToRGB):
    def XYZ2RGB(self,xyz):
        shape=xyz.shape
        lms=xyz.reshape(-1,3)@self.M_CAT02.T
        adapted=(lms/self.LMS_white)@self.M_CAT02_inv.T
        return (adapted@self.M_XYZ_to_sRGB.T).clamp_min(0).reshape(shape)

def display_encode(linear):
    # Per-channel highlight shoulder approaches white smoothly; dark/midtone GS
    # values remain unchanged. Do not hard-clip radiance before this operation.
    linear=linear.clamp_min(0)
    x=torch.where(linear<=.7,linear,.7+.3*(1-torch.exp(-(linear-.7)/.3)))
    return torch.where(x<=.0031308,12.92*x,1.055*x**(1/2.4)-.055).clamp(0,1)

def integrate(rays_o,rays_d,num_samples,t_vals,query_tensor,temp_converter,batch_size=128,
              strength=.00002,sigma_a=1.,is_norm_samples=False,args=None,depth_map=None,
              debug_mask=False,scale_ratio=.12,smoke_strengh=.08,exposure=.8,threshold=.6,
              fuel2temp=None,render_smoke=True,color_field=None,temp_query_tensor=None,**kwargs):
    # Use every interval in the combined coarse/fine sample array, with no
    # duplicated tail interval. Clip intervals at geometry, not just sample starts.
    n=t_vals.shape[-1]-1
    T=torch.ones_like(rays_o[...,:1]);xyz=torch.zeros_like(rays_o);smoke=torch.zeros_like(rays_o)
    lo=torch.tensor(args.bounding_box['min'],device=rays_o.device)
    hi=torch.tensor(args.bounding_box['max'],device=rays_o.device)
    depth=depth_map.reshape(*rays_o.shape[:2],1) if depth_map is not None else None
    if temp_query_tensor is None:temp_query_tensor=fuel2temp(query_tensor)
    for start in range(0,n,batch_size):
        end=min(start+batch_size,n)
        a=t_vals[...,start:end];b=t_vals[...,start+1:end+1]
        if depth is not None:b=torch.minimum(b,depth)
        dt=(b-a).clamp_min(0)
        p=rays_o.unsqueeze(2)+rays_d.unsqueeze(2)*((a+b)*.5).unsqueeze(-1)
        p=2*(p-lo)/(hi-lo)-1
        fuel=interp_data(p,query_tensor).clamp(0,1)
        temp=interp_data(p,temp_query_tensor).clamp_min(0)
        # Density follows the scalar smoothly, avoiding a constant-density box
        # for any nonzero interpolation tail. This is still a visual smoke proxy.
        density=fuel*sigma_a
        tau=density*dt
        transmission=torch.exp(-tau)
        before=T*torch.exp(-(torch.cumsum(tau,dim=-1)-tau))
        integrated=torch.where(density>1e-7,-torch.expm1(-tau)/density.clamp_min(1e-7),dt)
        emission=temp_converter(temp*scale_ratio)
        xyz+=(before.unsqueeze(-1)*emission*(strength*integrated).unsqueeze(-1)).sum(dim=2)
        if render_smoke:
            soot=((threshold-fuel)/threshold).clamp(0,1)*(fuel>1e-3)
            smoke+=(before*(1-transmission)*soot*smoke_strengh).sum(dim=-1,keepdim=True)
        T*=transmission.prod(dim=-1,keepdim=True)
    return temp_converter.XYZ2RGB(xyz)+smoke,T
