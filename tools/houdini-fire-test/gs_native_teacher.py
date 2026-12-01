"""GS-supported FieryGS solid states -> Houdini sources -> paired gas fields.

prepare uses the fire_gaussian_win Python; sources/simulate use Houdini hython.
No advected FieryGS fuel/gas is reused. All emission is anchored to solid nodes.
"""
import argparse
import hashlib
import json
from pathlib import Path
import sys
import numpy as np

ROOT = Path('D:/interiorgs_data/houdini-gs/gs-native-teacher-v1')
BASE = ROOT.parent/'scene-fire/native-chair-20260923'
OLD = BASE.parent/'native-chair-optimized-20260923'
TOOLS = Path(__file__).resolve().parent
FPS = 24
FRAMES = 145
SPEED = 2.  # normalized FieryGS time units per Houdini second, not SI seconds
LOWER = [1.45, -.15, 2.75]
UPPER = [3.6, 2.45, 4.85]

def write(path, data):
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding='utf-8')

def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def prepare():
    from scipy.spatial import cKDTree
    import optimize_native_chair as native
    ROOT.mkdir(parents=True, exist_ok=True)
    native.ROOT = ROOT/'solid-control'
    if not (native.ROOT/'beta-0/0300.npz').exists():
        native.simulate(0, steps=300, save=True)
    g = np.load(BASE/'geometry.npz')
    meta = json.loads((BASE/'geometry.json').read_text())
    nodes = g['nodes']
    native_position = np.array(meta['bounding_box']['min']) + nodes*meta['spacingM']
    position = native_position[:, [0, 2, 1]] * [1, 1, -1]
    # Transfer only normals from the same selected object; never source a nearby table.
    surfaces = np.load(BASE.parent/'surfaces.npz')
    selected = surfaces['owner'] == meta['instance']
    distance, index = cKDTree(surfaces['position'][selected]).query(position)
    normals = surfaces['normal'][selected][index]
    assert np.allclose(native_position, position[:, [0, 2, 1]]*[1, -1, 1])
    for case, folder in [('spread', OLD/'beta-48'), ('no-spread', native.ROOT/'beta-0')]:
        out = ROOT/case
        out.mkdir(exist_ok=True)
        occupancy, temperature, hashes = [], [], {}
        for frame in range(0, 301, 2):
            path = folder/f'{frame:04d}.npz'
            state = np.load(path)
            occupancy.append(state['occupancy'][tuple(nodes.T)])
            temperature.append(state['wood'][tuple(nodes.T)])
            hashes[str(frame)] = sha(path)
        occupancy = np.asarray(occupancy)
        temperature = np.asarray(temperature)
        burning = (temperature >= 1) & (occupancy > 0)
        assert np.isfinite(temperature).all() and np.isfinite(occupancy).all()
        assert (np.diff(occupancy, axis=0) <= 1e-6).all()
        assert not burning[:, ~g['reachable']].any()
        if case == 'no-spread':
            assert not burning[:, ~g['seed']].any()
        np.savez_compressed(out/'solid.npz', position=position, normal=normals,
            occupancy=occupancy, temperature=temperature, burning=burning,
            seed=g['seed'], lower=g['lower'], time=np.arange(151)*.08)
        write(out/'solid.json', dict(instance=116, source=str(folder), beta=48 if case=='spread' else 0,
            geometry=meta, stateHashes=hashes, geometryHash=sha(BASE/'geometry.npz'),
            surfaceHash=sha(BASE.parent/'surfaces.npz'), sourceNodes=len(nodes),
            firstBurning=int(burning[0].sum()), lastBurning=int(burning[-1].sum()),
            lastBurningOutsideSeed=int(burning[-1, ~g['seed']].sum()),
            lastBurningLower=int(burning[-1, g['lower']].sum()),
            maxNormalTransferDistance=float(distance.max()),
            limits='FieryGS normalized solid conduction, finite occupancy and ignition latch; no gas-to-solid feedback.'))
        print(case, int(burning[-1].sum()), flush=True)

def sources(case):
    import hou
    out = ROOT/case
    s = np.load(out/'solid.npz')
    dx = .025
    # Small source grid; full gas domain is independent and includes the plume.
    lo = np.floor((s['position'].min(0)-.09)/dx)*dx
    dims = np.ceil((s['position'].max(0)+.09-lo)/dx).astype(int)
    hi = lo+dims*dx
    rows, cols, weights = [], [], []
    # Open GS meshes have unreliable inside/outside. Emit on both sides of a thin
    # surface, symmetrically, with an explicit maximum offset of 3 cm.
    for offset, weight in [(-.03, .25), (-.015, .25), (.015, .25), (.03, .25)]:
        p = s['position'] + s['normal']*offset
        q = (p-lo)/dx-.5
        base = np.floor(q).astype(int)
        frac = q-base
        for x in (0,1):
          for y in (0,1):
           for z in (0,1):
            delta = np.array([x,y,z]); index=base+delta
            assert ((index>=0)&(index<dims)).all()
            rows.extend((index[:,2]*dims[1]+index[:,1])*dims[0]+index[:,0])
            cols.extend(np.arange(len(p)))
            weights.extend(np.prod(np.where(delta,frac,1-frac),axis=1)*weight)
    rows=np.array(rows);cols=np.array(cols);weights=np.array(weights)
    folder=out/'sources';folder.mkdir(exist_ok=True)
    records=[]
    for frame in range(FRAMES):
        time=frame/FPS*SPEED
        # Hold the last observed solid state: no interpolation before ignition.
        i=min(int(np.floor((time+1e-8)/.08)),150)
        burning=s['burning'][i]
        # Remaining occupancy weights this visual source; this is not FieryGS's
        # exact (noise-modulated linear) depletion rate, kilograms or watts.
        release=s['occupancy'][i]*burning
        grid=np.bincount(rows, weights=weights*release[cols], minlength=int(np.prod(dims))).astype(np.float32)
        assert np.isclose(grid.sum(),release.sum(),rtol=1e-5)
        g=hou.Geometry();g.addAttrib(hou.attribType.Prim,'name','')
        for name, scale in [('burn',.65),('temperature',.975),('density',.04)]:
            volume=g.createVolume(*map(int,dims),hou.BoundingBox(*(lo.tolist()+hi.tolist())))
            volume.setAttribValue('name',name);volume.setAllVoxels((grid*scale).tolist())
        path=folder/f'source.{frame+1:04d}.bgeo.sc';g.saveToFile(str(path))
        records.append(dict(frame=frame+1,modelTime=time,solidIndex=i,burning=int(burning.sum()),
            outsideSeed=int(burning[~s['seed']].sum()),lower=int(burning[s['lower']].sum()),
            sourceSum=float(grid.sum()),sha256=sha(path)))
    write(out/'source_manifest.json',dict(schema='gs-native-to-pyro-v1',source=str(folder),
        instance=116,frames=FRAMES,fps=FPS,speed=SPEED,collisionShellM=.005,
        dimensions=dims.tolist(),lower=lo.tolist(),upper=hi.tolist(),rows=records,
        solidStateSha256=sha(out/'solid.npz'),sourceTimeUnits='normalized FieryGS units',
        visualScales={'burn':.65,'temperature':.975,'density':.04},
        geometrySupport='GS-supported chair 116 triangles rasterized without gap filling',
        maximumNormalOffsetM=.03,sourceRaster='cloud-in-cell; X fastest, Y up; no geometric fallback emitter',
        note='Surface occupancy times ignition gate drives sources. No FieryGS gas field copied. Two model units per gas second, not physically coupled.'))
    print('SOURCES',case,FRAMES,flush=True)

def simulate(case):
    out=ROOT/case/'pyro'
    script=(TOOLS/'run_test.py').read_text(encoding='utf-8')
    script=script.replace("ROOT = Path('D:/interiorgs_data/houdini-fire-test') / time.strftime('%Y%m%d-%H%M%S')",f'ROOT = Path({str(out)!r})')
    # Same Pyro settings for both cases; geometry and boundary conditions match.
    marker="if args.domain_lower is not None and args.domain_upper is not None:"
    script=script.replace(marker,"solver.setParms(dict(buoyancylift=.18, flames_lifespan=.45, turbulence=1.2, turbulence_swirlsize=.12, disturbance=2.2, disturbance_blocksize=.035, tempcooling=.7, soot_amount=.15, dissipation=.3))\n"+marker)
    script=script.replace("geo.saveToFile(str(ROOT / ('cache/fire.%04d.bgeo.sc' % frame)))", "geo.saveToFile(str(ROOT / ('cache/fire.%04d.bgeo.sc' % frame)))\n    vdb.geometry().saveToFile(str(ROOT / ('cache/fire.%04d.vdb' % frame)))")
    write(ROOT/case/'run_arguments.json',dict(voxelSize=.025,frames=FRAMES,domainLower=LOWER,domainUpper=UPPER))
    (ROOT/case/'executed_setup.py').write_text(script,encoding='utf-8')
    sys.argv=[str(TOOLS/'run_test.py'),'--voxel-size','.025','--frames',str(FRAMES),
        '--solid-source',str(ROOT/case/'source_manifest.json'),
        '--collision-ply',str(BASE.parent/'occluders.ply'),
        '--domain-lower',*map(str,LOWER),'--domain-upper',*map(str,UPPER)]
    exec(compile(script,str(ROOT/case/'executed_setup.py'),'exec'),{'__name__':'__main__'})

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('stage',choices=['prepare','sources','simulate'])
    parser.add_argument('--case',choices=['spread','no-spread'],default='spread');a=parser.parse_args()
    {'prepare':prepare,'sources':lambda:sources(a.case),'simulate':lambda:simulate(a.case)}[a.stage]()
