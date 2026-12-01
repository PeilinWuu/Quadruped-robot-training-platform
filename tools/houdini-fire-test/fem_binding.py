"""NumPy-only Hex8 embedding shared by CPython and Houdini's Python runtime."""
import json
import numpy as np
from thermo_fem import shape


class BakedFEM:
    def __init__(self,root):
        self.spec=json.loads((root/'mechanics.json').read_text())
        a=np.load(root/'fem-kinematics.npz');self.poses=a['position'];self.rest=a['rest'];self.elements=a['elements']
        self.cache={}

    def bind(self,points):
        spec=self.spec;basis=np.array(spec['basis']);c=np.array(spec['coeff']);bounds=np.array(spec['bounds']);dims=np.array(spec['dims'])
        local=(points-spec['origin'])@basis;u=local[:,0];v=local[:,1]
        w=local[:,2]-(c[0]+c[1]*u+c[2]*v+c[3]*u*u+c[4]*u*v)
        uvw=np.column_stack([u,v,w]);grid=(uvw-bounds[0])/(bounds[1]-bounds[0])*dims
        cell=np.clip(np.floor(grid).astype(int),0,dims-1);q=np.clip(2*(grid-cell)-1,-1,1)
        indices=(cell[:,0]*dims[1]+cell[:,1])*dims[2]+cell[:,2];elements=self.elements[indices];rest=self.rest[elements]
        # Project into the chosen hexahedron; keep the external offset, never snap GS to the proxy.
        for _ in range(8):
            n,d=shape(q);x=np.einsum('pa,pai->pi',n,rest);j=np.einsum('pai,paj->pij',rest,d)
            delta=np.linalg.solve(j,(points-x)[...,None])[...,0]
            q=np.clip(q+delta,-1,1)
        n,d=shape(q);x=np.einsum('pa,pai->pi',n,rest);j=np.einsum('pai,paj->pij',rest,d)
        grad=d@np.linalg.inv(j)
        return elements,n,grad,points-x,points[:,1]<=spec['origin'][1]

    def __call__(self,points,frame,spec=None):
        points=np.asarray(points);key=(points.shape,points.tobytes())
        if key not in self.cache:self.cache[key]=self.bind(points)
        elements,n,grad,offset,fixed=self.cache[key];nodes=self.poses[int(frame)][elements]
        f=np.einsum('pai,paj->pij',nodes,grad)
        moved=np.einsum('pa,pai->pi',n,nodes)+np.einsum('pij,pj->pi',f,offset)
        moved[fixed]=points[fixed];f[fixed]=np.eye(3)
        return moved,f
