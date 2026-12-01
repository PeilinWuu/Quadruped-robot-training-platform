"""Hython: static geometry, char-only GS and a shorter, resolved Pyro flame."""
import json
import shutil
import sys
from pathlib import Path
import hou
import numpy as np
import gs_generalization as g

ROOT=Path('D:/interiorgs_data/houdini-gs/gs-char-refine-v5')
OLD=ROOT.parent/'gs-generalization-v2/chair116-damage'
CASE='chair116-char'
OUT=ROOT/CASE
OUT.mkdir(parents=True,exist_ok=True)
g.ROOT=ROOT
for name in ['solid.npz','solid.json','collision-map.npz','damage-map.bin','damage-fuel.bin','damage.json']:
    if not (OUT/name).exists():shutil.copy2(OLD/name,OUT/name)
appearance=json.loads((OUT/'damage.json').read_text())
appearance.update(appearance='char-only',geometryStatic=True,rules='Local fuel-loss color multiplier only; position, covariance and opacity are unchanged.')
for row in appearance['rows']:row.pop('invisibleGaussians',None)
g.write(OUT/'damage.json',appearance)
rng=np.random.default_rng(116)
directions=rng.normal(size=(16,3));directions/=np.linalg.norm(directions,axis=1,keepdims=True)
frequencies=directions*(2*np.pi/rng.uniform(.06,.15,size=16))[:,None]
phase=rng.uniform(0,2*np.pi,size=16);rates=rng.uniform(-4,4,size=16)
def modulation(position,time):
    # Coherent unresolved source variation, normalized to conserve total release.
    # Never adds new burning nodes or changes solid state / ignition.
    signal=np.sin(position@frequencies.T+phase+time*rates).sum(1)/np.sqrt(8)
    return np.clip(np.exp(signal*.9),.15,3.)
if not (OUT/'source_manifest.json').exists():
    g.sources(CASE,speed_override=3.,source_scales=[('burn',.25),('temperature',.45),('density',.015)],source_modulation=modulation)
m=json.loads((OUT/'source_manifest.json').read_text())
assert not m['dynamic']
params=dict(buoyancylift=.10,flames_lifespan=.38,turbulence=1.1,turbulence_swirlsize=.14,
    turbulence_usecontrol=0,disturbance=2.0,disturbance_blocksize=.045,
    enable_shredding=1,shredding=1.5,shredding_blocksize=.045,
    enable_terminal_velocity=1,terminal_velocity=3.2,tempcooling=1.0,
    soot_amount=.10,dissipation=.35,source_voperator3=5)
if not (OUT/'pyro/report.json').exists():
    text=(g.TOOLS/'run_test.py').read_text()
    text=text.replace("ROOT = Path('D:/interiorgs_data/houdini-fire-test') / time.strftime('%Y%m%d-%H%M%S')",f'ROOT=Path({str(OUT/"pyro")!r})')
    text=text.replace('if args.domain_lower is not None and args.domain_upper is not None:',f'solver.setParms({params!r})\nif args.domain_lower is not None and args.domain_upper is not None:')
    text=text.replace("geo.saveToFile(str(ROOT / ('cache/fire.%04d.bgeo.sc' % frame)))","geo.saveToFile(str(ROOT / ('cache/fire.%04d.bgeo.sc' % frame)))\n    vdb.geometry().saveToFile(str(ROOT / ('cache/fire.%04d.vdb' % frame)))")
    (OUT/'executed_setup.py').write_text(text)
    sys.argv=['run_test.py','--frames',str(m['frames']),'--voxel-size','.015','--solid-source',str(OUT/'source_manifest.json'),
        '--collision-ply',str(OUT/'collision/collision.0001.bgeo.sc'),'--domain-lower',*map(str,m['gasLower']),'--domain-upper',*map(str,m['gasUpper'])]
    exec(compile(text,str(OUT/'executed_setup.py'),'exec'),{'__name__':'__main__'})
ranges={}
for frame in range(1,m['frames']+1):
    geo=hou.Geometry();geo.loadFromFile(str(OUT/f'pyro/cache/fire.{frame:04d}.bgeo.sc'))
    for p in geo.prims():
        x=np.frombuffer(p.allVoxelsAsString(),np.float32);assert np.isfinite(x).all()
        r=ranges.setdefault(p.attribValue('name'),[float('inf'),float('-inf')]);r[0]=min(r[0],float(x.min()));r[1]=max(r[1],float(x.max()))
scales=[max(.01,ranges[k][1]*1.01) for k in ['density','flame','temperature']]
sys.argv=['export_browser.py',str(OUT/'pyro'),'--first','1','--last',str(m['frames']),'--stride','2','--cell-size','.020',
    '--output',str(OUT/'volume'),'--lower',*map(str,m['gasLower']),'--upper',*map(str,m['gasUpper']),
    '--translation','0','0','0','--field-scales',*map(str,scales)]
exec(compile((g.TOOLS/'export_browser.py').read_text(),str(g.TOOLS/'export_browser.py'),'exec'),{'__name__':'__main__'})
s=np.load(OUT/'solid.npz');debug=np.stack([s['burning'].astype(np.uint8),np.rint(s['occupancy']*255).astype(np.uint8)],axis=-1)
(OUT/'solid-debug.bin').write_bytes(debug.tobytes())
g.write(OUT/'solid-debug.json',dict(position=s['position'].tolist(),frames=len(debug),sha256=g.sha(OUT/'solid-debug.bin'),motion=None))
meta=json.loads((OUT/'volume/metadata.json').read_text());meta['appearance']='char-only-static';meta['renderProfile']='linear-fire-v3'
g.write(OUT/'volume/metadata.json',meta)
assert max(max(f['clippedFraction']) for f in meta['frames'])==0
assert all(r['damage']==0 for r in m['rows'])
g.write(ROOT/'verification.json',dict(passed=True,fieldRanges=ranges,fieldScales=scales,rawFrames=m['frames'],browserFrames=len(meta['frames']),
    maxClippedFraction=0,staticGeometry=True,colliderHash=g.sha(OUT/'collision/collision.0001.bgeo.sc'),
    solidHashUnchanged=g.sha(OUT/'solid.npz')==g.sha(OLD/'solid.npz'),parameters=params,
    sourceVariation='16 seeded coherent Fourier modes, 6-15 cm, exp(.9*n) clamped .15..3, total active release normalized each frame; visual subgrid surrogate',
    limits='Visual Pyro parameters, not experimentally calibrated; char remains a fuel-loss appearance proxy.'))
print('CHAR REFINE VERIFIED',flush=True)
