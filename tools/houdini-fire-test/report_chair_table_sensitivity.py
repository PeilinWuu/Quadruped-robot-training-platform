"""Summarize completed controlled runs and write a self-contained interactive report."""
import json, shutil
from pathlib import Path
import numpy as np
from chair_table_sensitivity import ROOT,CASES
from chair_material_study import BASE,TOOLS,write,sha

labels={'baseline':'原场景基准 · 含水率 8% / 650 kg/m³','dry':'仅含水率降至 2%','moist':'仅含水率升至 16%',
 'light':'仅密度降至 450 kg/m³','dense':'仅密度升至 850 kg/m³','cut-45':'45 秒切断跨物体传热','no-cross':'始终关闭跨物体传热',
 'gap-0':'两物体代理 · 原位置','gap-15':'两物体代理 · 椅子拉远 15 cm','gap-30':'两物体代理 · 椅子拉远 30 cm',
 'gap-50':'两物体代理 · 椅子拉远 50 cm','room-rays':'完整房间遮挡 · 相同全配对采样'}
runs={k:json.loads((ROOT/k/'solid-report.json').read_text()) for k in CASES}
old=json.loads((BASE.parent/'chair-table-v1/spread/solid-report.json').read_text())
b=runs['baseline'];assert abs(b['tablePeakHRRW']-old['tablePeakHRRW'])<1e-8
assert abs(b['tableFirstIgnition']-old['tableFirstIgnition'])<1e-10
assert runs['no-cross']['tablePeakHRRW']==0 and runs['no-cross']['tableFirstIgnition'] is None
half=json.loads((ROOT/'dry-half/solid-report.json').read_text());dry=runs['dry']
assert abs(half['tableFirstIgnition']-dry['tableFirstIgnition'])<.1
assert abs(half['tablePeakHRRW']/dry['tablePeakHRRW']-1)<.01
for name,r in runs.items():
    assert r['tableFinalHRRW']==0 and r['maxMassErrorKg']<1e-7 and r['maxReturnFraction']<=.700001
    a=np.load(ROOT/name/'material-states.npz');assert not a['pilot'][a['owner']==113].any()
    if 'retractM' not in r['spec']:
        np.testing.assert_array_equal(a['position'],np.load(ROOT/'baseline/material-states.npz')['position'])
    if name=='cut-45':assert np.max(a['states'][91:,:,8])==0
    r['label']=labels[name]
    r['curve']=[dict(t=row['time'],**next(o for o in row['objects'] if o['id']==113)) for row in r.pop('rows')]
    r['points']=np.round(a['position'],5).tolist();r['owners']=a['owner'].tolist()
    # Diagnostic points only, not a fire rendering or moved original GS.
    r['temperature']=np.rint(a['states'][::10,:,0]).astype(int).tolist()
    r['burning']=a['states'][::10,:,6].astype(int).tolist()
write(ROOT/'comparison.json',runs)
verification=dict(passed=True,cases=len(runs),allFinalTableHRRZero=True,baselineReproduced=True,noTablePilot=True,
    massErrorMaxKg=max(r['maxMassErrorKg'] for r in runs.values()),halfDtCase='dry',
    halfDtIgnitionDeltaS=half['tableFirstIgnition']-dry['tableFirstIgnition'],
    halfDtPeakRelativeDifference=half['tablePeakHRRW']/dry['tablePeakHRRW']-1,
    caveat='Proxy distance series omits other geometry. Geometry ablation is not a physically validated prediction.')
write(ROOT/'verification.json',verification)
snap=ROOT/'implementation';snap.mkdir(exist_ok=True)
for p in TOOLS.glob('*.py'):shutil.copy2(p,snap/p.name)
for p in TOOLS.glob('*.json'):shutil.copy2(p,snap/p.name)
html=(TOOLS/'chair-table-sensitivity.html').read_text(encoding='utf-8')
(ROOT/'index.html').write_text(html.replace('/*RESULT_DATA*/',json.dumps(runs,ensure_ascii=False)),encoding='utf-8')
print('VERIFIED',verification,flush=True)
