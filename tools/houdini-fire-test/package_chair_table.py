"""Hython: package the completed pair cache with provenance."""
import sys,json,shutil
from chair_table_assets import ROOT,OUT
from chair_material_study import TOOLS,write,sha

r=json.loads((OUT/'pyro/report.json').read_text());m=r['solid_source']
assert len(r['frames'])==481 and not r['warnings']
fields=['density','flame','fuel_mask'];scales=[max(.01,r['fieldRanges'][f][1]*1.01) for f in fields]
sys.argv=['export_browser.py',str(OUT/'pyro'),'--first','1','--last','481','--stride','3','--cell-size','.025',
    '--output',str(OUT/'volume'),'--lower',*map(str,m['gasLower']),'--upper',*map(str,m['gasUpper']),
    '--translation','0','0','0','--field-scales',*map(str,scales),'--fields',*fields]
exec(compile((TOOLS/'export_browser.py').read_text(),str(TOOLS/'export_browser.py'),'exec'),{'__name__':'__main__'})
v=json.loads((OUT/'volume/metadata.json').read_text());v.update(renderProfile='material-fire-v1',appearance='char-only-static')
write(OUT/'volume/metadata.json',v);assert max(max(f['clippedFraction']) for f in v['frames'])==0
verification=json.loads((ROOT/'verification.json').read_text());verification.update(rawFrames=481,browserFrames=len(v['frames']),
    gasVoxelM=r['voxel_size'],gasWallSeconds=r['wall_seconds'],fieldRanges=r['fieldRanges'],pyroWarnings=r['warnings'],exportClipping=0,
    gasImplementationHash=r['implementationSha256'],sourceHash=sha(OUT/'source_manifest.json'))
snap=ROOT/'implementation';snap.mkdir(exist_ok=True)
paths=list(TOOLS.glob('*.py'))+list(TOOLS.glob('*.json'))+[TOOLS/f for f in ['viewer.js','browser-volume.ts','gs-source-overlay.js','gs-damage.js','index.html']]
verification['implementationHashes']={p.name:sha(p) for p in paths}
for p in paths:shutil.copy2(p,snap/p.name)
write(ROOT/'verification.json',verification)
print('PACKAGED PAIR',verification['tableIgnitionSeconds'],flush=True)
