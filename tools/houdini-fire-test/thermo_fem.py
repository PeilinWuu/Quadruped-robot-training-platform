"""Small offline total-Lagrangian Hex8 FEM, full 2x2x2 quadrature.

St Venant-Kirchhoff elasticity with a material eigenstrain; analytic force and
consistent tangent. Quasi-static Newton equilibrium, not prescribed bending.
No fracture, plasticity or contact model is claimed by this module.
"""
import itertools
import numpy as np

SIGNS=np.array(list(itertools.product([-1.,1.],repeat=3)))


def shape(q):
    q=np.atleast_2d(q)
    factors=(1+q[:,None,:]*SIGNS[None,:,:])/2
    n=factors.prod(2)
    d=np.stack([SIGNS[None,:,j]/2*np.prod(factors[:,:,[k for k in range(3) if k!=j]],axis=2) for j in range(3)],axis=2)
    return n,d


class HexSolid:
    def __init__(self,rest,elements,fixed):
        self.rest=np.asarray(rest);self.elements=np.asarray(elements);self.fixed=np.asarray(fixed)
        self.ndof=len(rest)*3;self.free=np.flatnonzero(np.repeat(~self.fixed,3))
        self.n,self.d=shape(SIGNS/np.sqrt(3))
        j=np.einsum('eai,qaj->eqij',self.rest[self.elements],self.d)
        self.dv=np.linalg.det(j)
        if self.dv.min()<=0:raise ValueError('Inverted rest element')
        self.grad=np.einsum('qai,eqij->eqaj',self.d,np.linalg.inv(j))
        dof=(self.elements[:,:,None]*3+np.arange(3)).reshape(-1,24)
        self.ii=np.broadcast_to(dof[:,:,None],(len(elements),24,24)).ravel()
        self.jj=np.broadcast_to(dof[:,None,:],(len(elements),24,24)).ravel()
        self.dof=dof

    def evaluate(self,x,young,nu,eigenstrain,rho,tangent=True):
        from scipy.sparse import coo_matrix
        f=np.einsum('eai,eqaj->eqij',x[self.elements],self.grad)
        det=np.linalg.det(f)
        e=.5*(np.swapaxes(f,2,3)@f-np.eye(3))-eigenstrain
        mu=young/(2*(1+nu));lam=young*nu/((1+nu)*(1-2*nu));tr=np.trace(e,axis1=2,axis2=3)
        s=2*mu[...,None,None]*e+lam[...,None,None]*tr[...,None,None]*np.eye(3)
        p=f@s
        local=np.einsum('eqij,eqaj,eq->eai',p,self.grad,self.dv)
        mass=np.einsum('qa,eq,eq->ea',self.n,rho,self.dv)
        local[:,:,1]+=mass*9.81
        residual=np.bincount(self.dof.ravel(),weights=local.ravel(),minlength=self.ndof)
        energy=float(np.sum(self.dv*(mu*np.sum(e*e,axis=(2,3))+.5*lam*tr*tr))+np.sum(mass*9.81*(x[self.elements,1]-self.rest[self.elements,1])))
        if not tangent:return energy,residual,None,float(det.min())
        # H_ai,bk = delta_ik ga.S.gb + lambda(Fga)i(Fgb)k
        #          + mu[(Fgb)i(Fga)k + (ga.gb)(FF^T)ik].
        g=self.grad;fg=np.einsum('eqij,eqaj->eqai',f,g)
        geo=np.einsum('eqai,eqij,eqbj,eq->eab',g,s,g,self.dv)
        h=np.einsum('eab,ik->eaibk',geo,np.eye(3))
        h+=np.einsum('eqai,eqbk,eq->eaibk',fg,fg,self.dv*lam)
        h+=np.einsum('eqbi,eqak,eq->eaibk',fg,fg,self.dv*mu)
        gg=np.einsum('eqaj,eqbj->eqab',g,g);fft=f@np.swapaxes(f,2,3)
        h+=np.einsum('eqab,eqik,eq->eaibk',gg,fft,self.dv*mu)
        matrix=coo_matrix((h.reshape(-1), (self.ii,self.jj)),shape=(self.ndof,self.ndof)).tocsr()
        return energy,residual,matrix,float(det.min())

    def solve(self,start,young,nu,eigenstrain,rho):
        from scipy.sparse.linalg import spsolve
        from scipy.sparse import diags
        x=start.copy();x[self.fixed]=self.rest[self.fixed]
        history=[]
        for iteration in range(70):
            energy,r,h,det=self.evaluate(x,young,nu,eigenstrain,rho)
            rf=r[self.free];norm=float(np.max(abs(rf)));history.append(norm)
            if norm<2e-5:return x,dict(iterations=iteration,residualMaxN=norm,minDet=det,energyJ=energy)
            k=h[self.free][:,self.free];diag=np.maximum(abs(k.diagonal()),1.)
            direction=None
            for regularization in [0.,1e-8,1e-6,1e-4,.01]:
                step=spsolve(k+diags(diag*regularization),-rf)
                if np.isfinite(step).all() and rf@step<0:direction=step;break
            if direction is None:raise ValueError('FEM tangent has no descent direction')
            slope=float(rf@direction);alpha=1.
            for _ in range(24):
                candidate=x.copy();candidate.ravel()[self.free]+=alpha*direction
                en,rr,_,dd=self.evaluate(candidate,young,nu,eigenstrain,rho,False)
                if dd>.25 and (en<=energy+1e-4*alpha*slope or (abs(en-energy)<1e-11 and np.max(abs(rr[self.free]))<norm)):
                    x=candidate;break
                alpha*=.5
            else:raise ValueError(f'FEM line search failed, residual {norm}')
        raise ValueError(f'FEM did not equilibrate: {history[-5:]}')


def mechanical_checks():
    """Patch objectivity and independent finite-difference checks, one small element."""
    from scipy.spatial.transform import Rotation
    rest=SIGNS*np.array([.1,.06,.004]);m=HexSolid(rest,np.arange(8)[None,:],np.zeros(8,bool))
    young=np.full((1,8),2e9);rho=np.zeros((1,8));eigen=np.zeros((1,8,3,3))
    rigid=rest@Rotation.from_rotvec([.13,.07,-.09]).as_matrix().T+[.02,.03,.04]
    energy,r,_,_=m.evaluate(rigid,young,.28,eigen,rho)
    assert abs(energy)<1e-15 and abs(r).max()<1e-7
    rigid_force=float(abs(r).max())
    rng=np.random.default_rng(41);x=rest+rng.normal(size=rest.shape)*2e-5
    energy,r,h,_=m.evaluate(x,young,.28,eigen,rho);direction=rng.normal(size=rest.shape);direction/=np.linalg.norm(direction)
    eps=1e-7
    ep,rp,_,_=m.evaluate(x+eps*direction,young,.28,eigen,rho,False)
    em,rm,_,_=m.evaluate(x-eps*direction,young,.28,eigen,rho,False)
    force_error=abs((ep-em)/(2*eps)-r@direction.ravel())/max(1,abs(r@direction.ravel()))
    tangent_error=np.linalg.norm((rp-rm)/(2*eps)-h@direction.ravel())/np.linalg.norm(h@direction.ravel())
    # A compatible uniform free shrink must have zero stress.
    shrink=np.diag([.997,.999,.995]);free=rest@shrink.T;eig=np.broadcast_to(.5*(shrink.T@shrink-np.eye(3)),eigen.shape)
    _,stress,_,_=m.evaluate(free,young,.28,eig,rho,False)
    assert force_error<1e-5 and tangent_error<1e-6 and abs(stress).max()<1e-7
    return dict(rigidMotionForceMaxN=rigid_force,compatibleShrinkForceMaxN=float(abs(stress).max()),forceGradientRelativeError=float(force_error),tangentRelativeError=float(tangent_error))


if __name__=='__main__':print(mechanical_checks())
