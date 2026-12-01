"""Package a fixed-geometry material case; never overlay moved sources on unmoved GS."""
import argparse,json,sys,shutil
from pathlib import Path
import numpy as np
from chair_material_study import BASE,TOOLS,write,sha

ROOT=BASE.parent/'chair-table-sensitivity-v1'
p=argparse.ArgumentParser();p.add_argument('action',choices=['prepare','sources','package']);p.add_argument('--case',default='light');p.add_argument('--root',type=Path);a=p.parse_args()
if a.root:ROOT=a.root.resolve()
OUT=ROOT/a.case
r=json.loads((OUT/'solid-report.json').read_text())
assert r['geometry']['kind']=='original-room', 'Moved proxy cases cannot use the original GS geometry.'
if a.action in ['prepare','sources']:
    import chair_table_assets as assets
    assets.ROOT=ROOT;assets.OUT=OUT
    getattr(assets,a.action)()
    if a.action=='sources':
        m=json.loads((OUT/'source_manifest.json').read_text())
        m.update(sensitivityCase=a.case,sensitivitySpec=r['spec'])
        write(OUT/'source_manifest.json',m)
        state=np.load(OUT/'material-states.npz');dense=np.load(OUT/'solid.npz');patch=dense['materialPatch']
        fields=state['states'];first=state['firstIgnition'];area=state['area'];counts=np.bincount(patch,minlength=len(area))
        errors=[]
        for row in m['rows']:
            active=(first>=0)&(row['modelTime']>=first)
            direct=fields[row['solidIndex'],:,5]*area*active
            paired=fields[row['solidIndex'],patch,5]*(area/counts)[patch]*active[patch]
            errors.append(abs(direct.sum()-paired.sum()))
            assert abs(row['hrrW']-direct.sum())<1e-6
            if r['tableFirstIgnition'] is None or row['modelTime']<r['tableFirstIgnition']:
                assert paired[dense['owner']==113].sum()==0
        assert max(errors)<1e-6
        write(OUT/'source-verification.json',dict(passed=True,maxPairingErrorW=max(errors),noPrematureTableSource=True,case=a.case))
else:
    pyro=json.loads((OUT/'pyro/report.json').read_text());m=pyro['solid_source']
    assert len(pyro['frames'])==481 and not pyro['warnings']
    fields=['density','flame','fuel_mask'];scales=[max(.01,pyro['fieldRanges'][f][1]*1.01) for f in fields]
    sys.argv=['export_browser.py',str(OUT/'pyro'),'--first','1','--last','481','--stride','3','--cell-size','.025',
      '--output',str(OUT/'volume'),'--lower',*map(str,m['gasLower']),'--upper',*map(str,m['gasUpper']),
      '--translation','0','0','0','--field-scales',*map(str,scales),'--fields',*fields]
    exec(compile((TOOLS/'export_browser.py').read_text(),str(TOOLS/'export_browser.py'),'exec'),{'__name__':'__main__'})
    v=json.loads((OUT/'volume/metadata.json').read_text());v.update(renderProfile='material-fire-v1',appearance='char-only-static')
    write(OUT/'volume/metadata.json',v);assert max(max(f['clippedFraction']) for f in v['frames'])==0
    write(OUT/'render-verification.json',dict(passed=True,case=a.case,rawFrames=481,browserFrames=len(v['frames']),
      voxelM=pyro['voxel_size'],pyroWarnings=pyro['warnings'],exportClipping=0,sourceHash=sha(OUT/'source_manifest.json'),
      note='Recomputed visual Pyro cache, 12x material clock, fixed GS geometry. Not unified-time CFD.'))
    print('PACKAGED',a.case,flush=True)
