"""Explicit visual hypotheses, not a measurement or chemical identification.

NIST SP 1246/TN 2129 motivate separating cover, barrier and filling. Parameters
below are assumed priors; even FDS's couch.fds says its properties are fabricated.
"""
import copy

def layered_seats(base):
    foam=dict(name='assumed flexible PU-like foam',density=35.,cp=1450.,conductivity=.04,
        charConductivity=.025,charYield=.08,moistureRatio=.02,arrheniusA=1e8,
        activationEnergy=120000.,pyrolysisHeat=400000.,heatOfCombustion=26000000.,combustionEfficiency=.85,sootYield=.06)
    textile=dict(name='assumed cellulosic/mixed textile cover',density=260.,cp=1400.,conductivity=.065,
        charConductivity=.04,charYield=.15,moistureRatio=.06,arrheniusA=3e7,
        activationEnergy=110000.,pyrolysisHeat=250000.,heatOfCombustion=18000000.,combustionEfficiency=.85,sootYield=.02)
    coated=dict(name='assumed coated synthetic upholstery; not identified PU/PVC',density=650.,cp=1600.,conductivity=.16,
        charConductivity=.07,charYield=.18,moistureRatio=.01,arrheniusA=1e9,
        activationEnergy=140000.,pyrolysisHeat=500000.,heatOfCombustion=24000000.,combustionEfficiency=.85,sootYield=.10)
    barrier=dict(name='hypothetical intact inert barrier',density=180.,cp=1000.,conductivity=.035,
        charConductivity=.035,reactiveFraction=0.,moistureRatio=0.)
    result={}
    for name,cover,barrierOn in [('textile_foam',textile,False),('coated_foam',coated,False),('barrier_foam',textile,True)]:
        m=copy.deepcopy(base);m['name']=name+'; assumed cover/fill assembly'
        m['layers']=[.0008]+([.001] if barrierOn else [])+[.0015,.003,.006,.01,.0195]
        m['layerMaterials']=[cover]+([barrier] if barrierOn else [])+[foam]*5
        m['note']='Hypothesis only. 40 mm foam, 0.8 mm cover; optional intact 1 mm barrier. No barrier failure, melting or dripping model.'
        result[name]=m
    return result

HYPOTHESES={
 'visualEvidence':'Rendered scene shows repeated green padded seats and brown wood-like frames/tables. Smooth green covers may be textile or coated synthetic upholstery; images do not identify polymer, hidden fill or treatment.',
 'likelyParts':{'frame':'wood-like finish; solid wood vs veneered/composite core unresolved','seatCover':'textile or coated synthetic candidates','seatFill':'flexible foam candidate; hidden, low confidence','barrier':'not visible; counterfactual sensitivity case only'},
 'sources':['https://www.nist.gov/publications/assessing-predictive-capability-real-scale-residential-upholstered-furniture-mock-fires','https://www.nist.gov/publications/full-scale-experiments-demonstrate-flammability-risk-residential-upholstered-furniture','https://github.com/firemodels/fds/blob/master/Verification/Fires/couch.fds'],
 'parameterEvidence':'All numerical properties and kinetics are assumed. No parameter is claimed to be fitted to the captured furniture; no probability ranking has been measured.'
}
