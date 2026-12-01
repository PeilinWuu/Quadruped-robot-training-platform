"""Hython: export fixed-range material-fire cache and verify paired artifacts."""
import sys
import json
import numpy as np
import shutil
from chair_material_study import OUT,TOOLS,ROOT,write,sha

r=json.loads((OUT/'pyro/report.json').read_text());m=r['solid_source']
assert r['resolvedSwitches']==dict(enable_disturbance=1,enable_shredding=1,enable_turbulence=1,enable_viscosity=0)
assert r['implementationSha256']==sha(TOOLS/'chair_reference_pyro.py')
fields=['density','flame','fuel_mask'];scales=[max(.01,r['fieldRanges'][k][1]*1.01) for k in fields]
sys.argv=['export_browser.py',str(OUT/'pyro'),'--first','1','--last',str(m['frames']),'--stride','3','--cell-size','.018',
    '--output',str(OUT/'volume'),'--lower',*map(str,m['gasLower']),'--upper',*map(str,m['gasUpper']),
    '--translation','0','0','0','--field-scales',*map(str,scales),'--fields',*fields]
exec(compile((TOOLS/'export_browser.py').read_text(),str(TOOLS/'export_browser.py'),'exec'),{'__name__':'__main__'})
meta=json.loads((OUT/'volume/metadata.json').read_text());meta.update(renderProfile='material-fire-v1',appearance='char-only-static')
write(OUT/'volume/metadata.json',meta)
assert max(max(f['clippedFraction']) for f in meta['frames'])==0
a=np.load(OUT/'material-states.npz');report=json.loads((OUT/'solid-report.json').read_text());source=json.loads((OUT/'source_manifest.json').read_text())
verification=dict(passed=True,assumedMaterials=True,onlyInstance=116,geometryStatic=True,
    peakKW=report['peakKW'],rawFrames=m['frames'],browserFrames=len(meta['frames']),grid=meta['dimensions'],
    maxExportClipping=0,gasFields=r['fieldRanges'],sourceHash=sha(OUT/'source_manifest.json'),
    materialHash=sha(OUT/'materials.json'),solidHash=sha(OUT/'solid.npz'),
    maxSolidMassErrorKg=max(abs(row['massErrorKg']) for row in report['rows']),
    maxSolidEnergyResidualJ=max(row['maxEnergyBalanceErrorJ'] for row in report['rows']),
    newlyIgnitedOutsidePilot=int(((a['firstIgnition']>=0)&~a['pilot']).sum()),
    noPilotControl=json.loads((OUT/'no-ignition-control.json').read_text()),
    noReturnControl=json.loads((OUT/'no-return-control.json').read_text()),
    materialContract=json.loads((ROOT/'material-contract.json').read_text()),
    pyroWarnings=r['warnings'],pyroWallSeconds=r['wall_seconds'],resolvedPyroSwitches=r['resolvedSwitches'],
    clippingScope='Value-range clipping in browser export only; gas domain has open boundaries.',
    reference=r['referenceUrl'],referenceHash=r['referenceSha256'])
assert not r['warnings'],r['warnings']
snapshot=ROOT/'implementation';snapshot.mkdir(exist_ok=True)
paths=list(TOOLS.glob('*.py'))+[TOOLS/'viewer.js',TOOLS/'browser-volume.ts',TOOLS/'gs-damage.js',TOOLS/'gs-source-overlay.js',TOOLS/'index.html']+list(TOOLS.glob('*config.json'))
verification['implementationHashes']={p.name:sha(p) for p in paths}
verification['solidRunScriptHash']=report['codeHash']
verification['provenanceNote']='Implementation snapshot includes later control, verification and UI additions; solidRunScriptHash records the original material-run script.'
for p in paths:shutil.copy2(p,snapshot/p.name)
shutil.copy2(TOOLS.parents[1]/'docs/CHAIR_MATERIAL_COMBUSTION_2026-09-27.md',ROOT/'README.md')
write(ROOT/'verification.json',verification)
print('PACKAGED MATERIAL CHAIR',verification['peakKW'],flush=True)
