"""Small SI-unit columns. These are numerical benchmarks, not cone-test replicas."""
import copy,json
from pathlib import Path
import numpy as np
from solid_model import SolidModel
from material_hypotheses import layered_seats

HERE=Path(__file__).resolve().parent
BASE=json.loads((HERE/'solid_config.json').read_text())

def sample(area=.01,combustible=True):
    return dict(pointCloud=True,area=np.array([[area]]),present=np.ones((1,1),bool),
                combustible=np.full((1,1),combustible),x=np.zeros((1,1)),z=np.zeros((1,1)),height=np.zeros((1,1)))

def config(material='textile_foam',back=10):
    c=copy.deepcopy(BASE);c.update(diagnosticsEnabled=True,feedbackFraction=0,backConvection=back)
    c['pilot'].update(positionXZ=[0,0],radius=1.,fluxWm2=0.)
    c['material']=layered_seats(BASE['material']).get(material,copy.deepcopy(BASE['material']))
    if material=='wood':c['material']['layers']=[.001,.002,.003,.004]
    if material=='bare_foam':
        original=layered_seats(BASE['material'])['textile_foam']
        c['material']=original;c['material']['layers']=original['layers'][1:];c['material']['layerMaterials']=original['layerMaterials'][1:]
    return c

def exact_slab_cell_means(n,t,length=.02,k=.15,rho=500,cp=1500,flux=1000):
    # Fourier-series continuum solution: constant front heat flux, insulated
    # back, uniform initial ambient temperature, constant material properties.
    edges=np.linspace(0,1,n+1);a,b=edges[:-1],edges[1:]
    fo=k*t/(rho*cp*length**2)
    steady=1/3-(a+b)/2+(a*a+a*b+b*b)/6
    modes=np.arange(1,1001)[:,None]*np.pi
    avgcos=(np.sin(modes*b)-np.sin(modes*a))/(modes*(b-a))
    transient=(2/(modes*modes)*np.exp(-modes*modes*fo)*avgcos).sum(0)
    return BASE['ambientK']+flux*length/k*(fo+steady-transient)

def conduction_reference():
    rows=[]
    for n in [10,20,40]:
        c=config('wood',back=0);c.update(convection=0)
        c['material'].update(layers=[.02/n]*n,emissivity=0,moistureRatio=0)
        m=SolidModel(c,sample(combustible=False));dt=.05
        for _ in range(1200):m.step(dt,external_flux=1000.)
        exact=exact_slab_cell_means(n,60);err=float(abs(m.T[0,0]-exact).max())
        rows.append(dict(layers=n,maxErrorK=err,computed=m.T[0,0].tolist(),analytic=exact.tolist(),
                         massErrorKg=m.summary()['massErrorKg'],energyErrorJ=m.maxEnergyError))
    return rows
