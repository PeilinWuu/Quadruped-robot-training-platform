"""Independent budgets, causal pairing, no-cross control and time-step check."""
import json
import numpy as np
from chair_table_assets import ROOT,OUT
from chair_material_study import write

a=np.load(OUT/'material-states.npz');d=np.load(OUT/'solid.npz');r=json.loads((OUT/'solid-report.json').read_text())
c=json.loads((ROOT/'no-cross/solid-report.json').read_text());h=json.loads((ROOT/'half-dt/solid-report.json').read_text())
m=json.loads((OUT/'source_manifest.json').read_text());table=a['owner']==113
states=a['states'];first=a['firstIgnition']
assert not a['pilot'][table].any()
assert r['tableFirstIgnition'] is not None and c['tableFirstIgnition'] is None and c['tablePeakHRRW']==0
assert abs(r['tableFirstIgnition']-h['tableFirstIgnition'])<.1
assert abs(r['tablePeakHRRW']/h['tablePeakHRRW']-1)<.01
assert r['tableIgnitedPatches']==h['tableIgnitedPatches']
assert all(not e['externalPilot'] for e in r['events'] if e['object']==113)
assert r['maxReturnFraction']<.71
patch=d['materialPatch'];counts=np.bincount(patch,minlength=len(a['area']));assert (counts>0).all()
area=a['area'][patch]/counts[patch];errors=[]
for row in m['rows']:
    i=row['solidIndex'];t=row['modelTime'];causal=(first>=0)&(t>=first)
    expected=states[i,:,5]*a['area']*causal
    actual=states[i,patch,5]*area*causal[patch]
    errors.append(abs(actual.sum()-expected.sum()))
    assert abs(actual.sum()-row['hrrW'])<1e-6
    if t<r['tableFirstIgnition']:assert actual[d['owner']==113].sum()==0
assert max(errors)<1e-6
assert r['rows'][-1]['objects'][0]['hrrW']==0
write(ROOT/'verification.json',dict(passed=True,onlyExternalPilot=116,receivingObject=113,
    minimumSupportedGapM=r['minimumSupportedSurfaceDistanceM'],tableIgnitionSeconds=r['tableFirstIgnition'],
    halfDtIgnitionSeconds=h['tableFirstIgnition'],tablePeakKW=r['tablePeakHRRW']/1000,
    halfDtPeakKW=h['tablePeakHRRW']/1000,tableIgnitedAreaCm2=r['tableIgnitedAreaM2']*10000,
    tableMaxC=r['tableMaxTemperatureK']-273.15,tableReceivedKJ=r['tableCrossReceivedJ']/1000,
    noCrossTablePeakKW=c['tablePeakHRRW']/1000,noCrossTableIgnition=c['tableFirstIgnition'],
    sourcePairingMaxErrorW=max(errors),tableSourceBeforeIgnition=False,finalTableHRRW=0,
    conclusion='Local secondary ignition, not sustained whole-table spread. Assumed material and reduced heat transfer.'))
print('PAIR VERIFICATION PASS',r['tableFirstIgnition'],r['tablePeakHRRW']/1000,flush=True)
