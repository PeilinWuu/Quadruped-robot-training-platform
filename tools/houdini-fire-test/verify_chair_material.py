"""Audit source causality, paired states, budgets and static geometry contract."""
import json
import numpy as np
from chair_material_study import OUT,ROOT,OLD,write,sha

a=np.load(OUT/'material-states.npz');s=np.load(OUT/'solid.npz')
m=json.loads((OUT/'source_manifest.json').read_text())
r=json.loads((OUT/'solid-report.json').read_text())
control=json.loads((OUT/'no-return-control.json').read_text())
assert np.isfinite(a['states']).all() and np.diff(a['states'][:,:,1],axis=0).max()<1e-5
assert np.all(a['states'][:,:,1]>=0)
assert not a['states'][:,:,5][a['time'][:,None]+1e-7<a['firstIgnition'][None,:]].any()
assert sha(OLD/'damage-map.bin')==sha(OUT/'damage-map.bin')
assert np.array_equal(s['position'],np.load(OLD/'solid.npz')['position'])
assert control['dt']==.025 and control['summary']['ignitedOutsidePilotM2']==0
assert control['releasedMJ']<r['rows'][-1]['releasedEnergyJ']/1e6
errors=[]
for row in m['rows']:
    i=row['solidIndex'];causal=(a['firstIgnition']>=0)&(a['firstIgnition']<=row['modelTime'])
    exact=float((a['states'][i,:,5]*causal)@a['area'])
    errors.append(abs(row['hrrW']-exact))
    assert row['damage']==0
    assert not s['burning'][i,(s['firstIgnition']<0)|(s['firstIgnition']>row['modelTime']+1e-7)].any()
    if exact==0:assert row['sourceSum']==0
# One unsupported thermal patch may have no fine GS node; quantify lost budget.
unmapped=np.setdiff1d(np.arange(len(a['area'])),s['materialPatch'])
lost=(a['states'][:,unmapped,5]*a['area'][unmapped]).sum(1)
assert max(errors)<max(.01,float(lost.max())+.01)
write(ROOT/'material-contract.json',dict(passed=True,materialTimeSeconds=240,gasTimeSeconds=20,
    timeAcceleration=12,sourceCausal=True,staticGeometry=True,GSMapUnchanged=True,
    thermalPatches=len(a['area']),coveredThermalPatches=len(np.unique(s['materialPatch'])),
    unmappedAreaM2=float(a['area'][unmapped].sum()),maxUnmappedHRRW=float(lost.max()),maxSourceHRRErrorW=max(errors),
    noReturnControl=control,partIgnitions={str(n):int((a['firstIgnition'][a['part']==n]>=0).sum()) for n in np.unique(a['part'])},
    maxMassErrorKg=max(abs(row['massErrorKg']) for row in r['rows']),
    maxEnergyResidualJ=max(row['maxEnergyBalanceErrorJ'] for row in r['rows'])))
print('MATERIAL CONTRACT PASS',max(errors))
