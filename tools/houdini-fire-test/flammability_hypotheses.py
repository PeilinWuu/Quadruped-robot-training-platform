"""User-requested more-flammable counterfactuals, NOT identified chair materials.

Ignition exposure, flame gates and heat-return fractions are not changed here.
Every preset is a material hypothesis, not a measured chemical formulation.
"""
import copy

PRESETS={
    'baseline':{},
    'faster':{'foam':{'activationEnergy':105000.}},
    'low-residue':{'cover':{'charYield':.03,'moistureRatio':.01},'foam':{'charYield':.01,'moistureRatio':.005}},
    'conductive':{'cover':{'charConductivity':.15},'foam':{'conductivity':.12,'charConductivity':.12}},
    'energetic':{'foam':{'heatOfCombustion':32000000.,'pyrolysisHeat':200000.,'cp':1100.}},
    'responsive':{'cover':{'charYield':.03,'charConductivity':.12,'moistureRatio':.01},
        'foam':{'activationEnergy':105000.,'charYield':.01,'moistureRatio':.005,
                'conductivity':.10,'charConductivity':.12,'pyrolysisHeat':200000.,'cp':1100.,'heatOfCombustion':30000000.}},
    'responsive-dense':{'cover':{'charYield':.03,'charConductivity':.12,'moistureRatio':.01},
        'foam':{'activationEnergy':105000.,'charYield':.01,'moistureRatio':.005,
                'conductivity':.10,'charConductivity':.12,'pyrolysisHeat':200000.,'cp':1100.,'heatOfCombustion':30000000.,'density':70.}},
    'responsive-thick':{'cover':{'charYield':.03,'charConductivity':.12,'moistureRatio':.01},
        'foam':{'activationEnergy':105000.,'charYield':.01,'moistureRatio':.005,
                'conductivity':.10,'charConductivity':.12,'pyrolysisHeat':200000.,'cp':1100.,'heatOfCombustion':30000000.},'foamThicknessScale':2.},
    'very-reactive':{'cover':{'charYield':.01,'charConductivity':.15,'moistureRatio':0.},
        'foam':{'activationEnergy':95000.,'charYield':.005,'moistureRatio':0.,
                'conductivity':.15,'charConductivity':.15,'pyrolysisHeat':150000.,'cp':1000.,'heatOfCombustion':32000000.}},
}

# A larger finite fuel inventory tests duration separately from easy ignition.
for energy in [110000,115000,120000]:
    preset=copy.deepcopy(PRESETS['responsive-dense'])
    preset['foamThicknessScale']=2.
    preset['foam'].update(activationEnergy=float(energy),conductivity=.06,cp=1300.,charYield=.02)
    PRESETS['deep-'+str(energy)]=preset

# Moderate finite inventory; retains the sustained case's reaction properties.
PRESETS['balanced']=copy.deepcopy(PRESETS['deep-115000'])
PRESETS['balanced']['foamThicknessScale']=1.5
PRESETS['balanced']['foam']['density']=45.


def apply(material,preset,max_layer_mm=None):
    p=PRESETS[preset];m=copy.deepcopy(material)
    m['name']='More-flammable chair hypothesis: '+preset+'; NOT measured'
    # Existing materials share foam dictionaries; break the aliases before edits.
    m['layerMaterials']=[copy.deepcopy(layer) for layer in m['layerMaterials']]
    for i,layer in enumerate(m['layerMaterials']):
        if 'foam' in layer.get('name',''):
            layer.update(p.get('foam',{}));m['layers'][i]*=p.get('foamThicknessScale',1.)
        elif i==0:layer.update(p.get('cover',{}))
    m['note']='User-requested flammability counterfactual. No measured identification, no changed ignition duration or flame gates.'
    if max_layer_mm is not None:
        import math
        if not math.isfinite(max_layer_mm) or max_layer_mm<=0:raise ValueError('Positive thermal layer resolution required')
        layers=[];properties=[]
        for dz,prop in zip(m['layers'],m['layerMaterials']):
            n=math.ceil(dz/(max_layer_mm*.001))
            layers.extend([dz/n]*n);properties.extend([copy.deepcopy(prop) for _ in range(n)])
        m['layers']=layers;m['layerMaterials']=properties
    return m
