"""Compiled segment/triangle BVH, to make static scene heat visibility tractable."""
import numpy as np
from numba import njit,prange

@njit(parallel=True,cache=True)
def trace(origins,targets,triangles,bounds,left,right,start,count,order):
    visible=np.ones(len(origins),np.bool_)
    for ray in prange(len(origins)):
        origin=origins[ray];delta=targets[ray]-origin;length=np.sqrt(np.dot(delta,delta))
        if length<.009:continue
        direction=delta/length;maxDistance=length-.008
        stack=np.empty(128,np.int64);stack[0]=0;size=1
        while size and visible[ray]:
            size-=1;node=stack[size];near=0.;far=maxDistance
            for axis in range(3):
                if abs(direction[axis])<1e-12:
                    if origin[axis]<bounds[node,0,axis] or origin[axis]>bounds[node,1,axis]:far=-1;break
                else:
                    a=(bounds[node,0,axis]-origin[axis])/direction[axis]
                    b=(bounds[node,1,axis]-origin[axis])/direction[axis]
                    near=max(near,min(a,b));far=min(far,max(a,b))
            if near>far:continue
            if count[node]==0:
                stack[size]=left[node];stack[size+1]=right[node];size+=2
                continue
            for k in range(start[node],start[node]+count[node]):
                tri=triangles[order[k]];edge1=tri[1]-tri[0];edge2=tri[2]-tri[0]
                h=np.cross(direction,edge2);det=np.dot(edge1,h)
                if abs(det)<1e-12:continue
                inv=1/det;s=origin-tri[0];u=inv*np.dot(s,h)
                if u<0 or u>1:continue
                q=np.cross(s,edge1);v=inv*np.dot(direction,q)
                if v<0 or u+v>1:continue
                t=inv*np.dot(edge2,q)
                if 1e-5<t<maxDistance:
                    visible[ray]=False;break
    return visible

class Visibility:
    def __init__(self,triangles):
        self.triangles=np.asarray(triangles,dtype=np.float64)
        centers=self.triangles.mean(axis=1);lo=self.triangles.min(axis=1);hi=self.triangles.max(axis=1)
        self.order=np.arange(len(triangles));bounds=[];left=[];right=[];start=[];count=[]
        def build(begin,end):
            node=len(bounds);inds=self.order[begin:end]
            bounds.append([lo[inds].min(axis=0),hi[inds].max(axis=0)])
            left.append(-1);right.append(-1);start.append(begin);count.append(end-begin)
            if end-begin>8:
                axis=np.argmax(np.ptp(centers[inds],axis=0));mid=(begin+end)//2
                self.order[begin:end]=inds[np.argpartition(centers[inds,axis],mid-begin)]
                left[node]=build(begin,mid);right[node]=build(mid,end);count[node]=0
            return node
        build(0,len(triangles))
        self.args=[np.asarray(bounds),np.asarray(left),np.asarray(right),np.asarray(start),np.asarray(count),self.order]

    def visible(self,origins,targets):
        return trace(np.asarray(origins,dtype=np.float64),np.asarray(targets,dtype=np.float64),self.triangles,*self.args)
