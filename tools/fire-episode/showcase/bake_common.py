"""Shared reproducible SideFX Flame-with-Smoke solver and fixed-grid exporter.

Requires a valid Houdini license. Source fields are artistic visual units;
neither the fire nor the agent jet is a calibrated combustion/pressure model.
"""
import argparse
import hashlib
import json
import runpy
import sys
import time
from pathlib import Path
import hou
import numpy as np

ROOT = Path(__file__).resolve().parents[3]
HERE = Path(__file__).resolve().parent
DEFAULT_REFERENCE = Path('D:/interiorgs_data/houdini-gs/chair-material-v1/reference/flame-with-smoke/flame_with_smoke/flame_with_smoke.hip')

def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def bake(kind):
    p = argparse.ArgumentParser()
    p.add_argument('--reference', type=Path, default=DEFAULT_REFERENCE)
    p.add_argument('--output', type=Path, default=ROOT/'outputs/fire_demo_showcase')
    a = p.parse_args()
    layout = json.loads((HERE/'demo-layout.json').read_text())
    settings = layout[kind]
    out = a.output.resolve()
    dest = out/(kind+'_solve')
    (dest/'cache').mkdir(parents=True, exist_ok=True)
    if kind == 'fire':
        audit = json.loads((out/'location-audit.json').read_text())
        collision = json.loads((out/'collision-manifest.json').read_text())
        room = ROOT/'outputs/home_flat_model_v04/Qiju80_Flat_v04.glb'
        if audit['sourcePosition'] != layout['sourcePosition'] or sha(room) != audit['apartmentSha256']:
            raise ValueError('Stale layout audit; run audit-location.mjs')
        if sha(room) != collision['sourceSha256'] or sha(out/'room-collision.obj') != collision['collisionSha256']:
            raise ValueError('Stale room collider; run prepare_collision.py')
    hou.setUpdateMode(hou.updateMode.Manual)
    hou.hipFile.load(str(a.reference.resolve()), suppress_save_prompt=True, ignore_load_warnings=True)
    hou.takes.setCurrentTake(hou.takes.rootTake())
    geo = hou.node('/obj/Flame_with_Smoke')
    solver = geo.node('flame_with_smoke')
    geo.parmTuple('t').set((0, 0, 0))
    geo.parmTuple('r').set((0, 0, 0))
    geo.parmTuple('s').set((1, 1, 1))
    lo, hi = np.array(settings['lower']), np.array(settings['upper'])
    cell = settings['cellSize']
    center = np.array(layout['sourcePosition']) if kind == 'fire' else np.array([0., 0., .025])
    src = geo.createNode('python', 'showcase_'+kind+'_source')
    # Fixed source grid. Pyro performs the subsequent 3-D advection, turbulence,
    # dissipation and (for fire) collision response, rather than analytic playback.
    src.parm('python').set('''import hou,numpy as np
g=hou.pwd().geometry();g.clear()
kind=%r;c=np.array(%r);cell=%r
lo=c-np.array([.52,.08,.30]) if kind=='fire' else np.array([-.09,-.09,-.025])
hi=c+np.array([.28,.39,.20]) if kind=='fire' else np.array([.09,.09,.10])
res=np.ceil((hi-lo)/cell).astype(int);hi=lo+res*cell
z,y,x=np.meshgrid(*[lo[i]+(np.arange(res[i])+.5)*cell for i in [2,1,0]],indexing='ij')
t=(hou.frame()-1)/24
radius=[.15,.13,.15] if kind=='fire' else [.045,.045,.065]
b=np.exp(-2*(((x-c[0])/radius[0])**2+((y-c[1])/radius[1])**2+((z-c[2])/radius[2])**2))
b*=np.clip(.85+.15*np.sin(x*31+z*24-t*7)*np.sin(y*27-t*9),.5,1)
if kind=='fire':
 # Surface-hugging seat patches and upright back patches on the actual sofa.
 # Unequal footprints and independent pulsation avoid a symmetric torch column.
 b=np.zeros_like(x)
 patches=[(-.30,-.025,-.10,.13,.035,.10),(-.12,-.02,-.04,.10,.04,.13),
          (.02,.00,-.05,.11,.045,.10),(.12,.025,.02,.08,.05,.09),
          (-.33,.13,.09,.10,.15,.032),(-.16,.20,.10,.09,.17,.035),
          (.02,.16,.09,.08,.13,.035)]
 for i,(px,py,pz,rx,ry,rz) in enumerate(patches):
  q=((x-c[0]-px)/rx)**2+((y-c[1]-py)/ry)**2+((z-c[2]-pz)/rz)**2
  b+=np.exp(-2*q)*(.7+.3*np.sin(t*(5.1+i*.47)+i*1.8))
 noise=np.clip(.65+.3*np.sin(x*57+z*39-t*6)*np.sin(y*43-z*29+t*8),.15,1)
 b=np.minimum(b*noise,1.2);ramp=min(1,max(0,t/.8))
 fields={'density':b*.55*ramp,'temperature':b*2*ramp,'fuel':b*ramp,'fuel_mask':b*ramp}
else:
 fields={'density':b*4,'temperature':b*0,'fuel':b*0,'fuel_mask':b*0,'v.x':b*.18*np.sin(t*9),'v.y':b*.12*np.cos(t*7),'v.z':b*3.8}
g.addAttrib(hou.attribType.Prim,'name','')
for name,v in fields.items():
 volume=g.createVolume(*map(int,res),hou.BoundingBox(*(lo.tolist()+hi.tolist())))
 volume.setAttribValue('name',name);volume.setAllVoxelsFromString(np.asarray(v,dtype=np.float32).tobytes())
''' % (kind, center.tolist(), min(.025, cell)))
    solver.setInput(0, src)
    params = dict(divsize=cell, timescale=1, minimumsubsteps=2, substeps=3,
        cacheenabled=1, cachemaxsize=512, clampsize=1,
        maxsizex=float(hi[0]-lo[0]), maxsizey=float(hi[1]-lo[1]), maxsizez=float(hi[2]-lo[2]),
        tx=float((hi[0]+lo[0])/2), ty=float((hi[1]+lo[1])/2), tz=float((hi[2]+lo[2])/2),
        srclimitframerange=0, collimitframerange=0,
        source_voperator1=5, source_vscale2=.35,
        source_rank4=0, source_volume4='density', source_vfield4='density', source_vscale4=.8, source_voperator4=1,
        soot_doemit=1, soot_amount=.6, flames_lifespan=.75, fuel_lifespan=.8, fluelmask_cooling=.8,
        buoyancylift=.18, dissipation=.035, tempcooling=.15,
        enable_disturbance=1, disturbance=1.8, disturbance_blocksize=.1,
        enable_turbulence=1, turbulence=.35, turbulence_swirlsize=.18,
        enable_shredding=1, shredding=1.5, shredding_blocksize=.1,
        enable_viscosity=0, wind_strength=0)
    if kind == 'fire':
        params.update(col_activate=1, col_type=1, col_animategeo=0, col_divsize=cell,
            flames_lifespan=.7, fuel_lifespan=.7, fluelmask_cooling=.8, source_vscale2=.55,
            buoyancylift=.14, tempcooling=.15, dissipation=.02, soot_doemit=1, soot_amount=.65,
            disturbance=3., disturbance_blocksize=.075, disturbance_controlfield='fuel',
            disturbance_controlrangemin=.02, disturbance_controlrangemax=.35,
            shredding=3., shredding_blocksize=.12, shredding_controlfield='fuel',
            shredding_controlrangemin=.02, shredding_controlrangemax=.35,
            turbulence=.9, turbulence_swirlsize=.22, turbulence_controlfield='fuel',
            turbulence_controlrangemin=.02, turbulence_controlrangemax=.5, turbulence_remapcontrol=0,
            enable_wind=1, wind_strength=.08)
        mesh = geo.createNode('file', 'actual_room_collision')
        mesh.parm('file').set(str(out/'room-collision.obj').replace('\\', '/'))
        sdf = geo.createNode('vdbfrompolygons', 'room_collision_sdf')
        sdf.setInput(0, mesh)
        sdf.setParms(dict(voxelsize=cell, unsigneddist=1, distancename='collision', exteriorbandvoxels=3))
        shell = geo.createNode('volumewrangle', 'thin_room_shell')
        shell.setInput(0, sdf);shell.parm('snippet').set('f@collision -= 0.008;')
        solver.setInput(1, shell)
    else:
        # Rebind the reference's first and fourth source slots to smoke/velocity.
        # Remaining fuel and temperature source fields are identically zero.
        params.update(col_activate=0, source_rank1=0, source_volume1='density', source_vfield1='density',
            source_vscale1=1, source_voperator1=1, source_rank4=1, source_volume4='v', source_vfield4='vel',
            source_vscale4=1, source_voperator4=1, buoyancylift=0, soot_doemit=0, dissipation=.25,
            disturbance=.6, disturbance_controlfield='density', turbulence=.25, turbulence_swirlsize=.08,
            enable_shredding=0, enable_wind=1, wind_strength=2.0,
            wind_directionx=0, wind_directiony=0, wind_directionz=1, addwindtovel=1)
    for key, value in params.items():
        parm = solver.parm(key)
        if parm is None:
            raise RuntimeError('Reference solver lacks required parameter '+key)
        if parm.isLocked():
            parm.lock(False)
        parm.set(value, follow_parm_reference=False)
    stride = 24//settings['fps']
    last = settings['frames']*stride
    hou.setFps(24);hou.playbar.setFrameRange(1, last)
    hip = dest/(kind+'.hipnc')
    bake_node=geo.node('pyrobakevolume1')
    reference_look=dict(schema='pyro-look-v1',intensityField='flame',colorField='fuel_mask',
        intensityScale=bake_node.parm('kfire').eval(),densityScale=bake_node.parm('densityscale').eval(),
        colorRange=[bake_node.parm('firecolorrangex').eval(),bake_node.parm('firecolorrangey').eval()],
        colorRamp=[list(bake_node.parm('firecolorramp').eval().lookup(float(t))) for t in np.linspace(0,1,256)],
        referenceSha256=sha(a.reference),referenceNode=bake_node.path(),displayExposure=1.)
    hou.hipFile.save(str(hip))
    hou.setUpdateMode(hou.updateMode.AutoUpdate)
    report = dict(schema='showcase-pyro-solve-v1', kind=kind, houdini=hou.applicationVersionString(),
        referenceSha256=sha(a.reference), implementationSha256=sha(Path(__file__)),
        parameters=params, fps=24, frames=[], scope='Offline Houdini Pyro artistic simulation; not calibrated physical temperatures or agent effectiveness.')
    start = time.perf_counter()
    for frame in range(1, last+1):
        hou.setFrame(frame);g = solver.geometry()
        if solver.errors():
            raise RuntimeError(solver.errors())
        if (frame-1)%stride == 0:
            g.saveToFile(str(dest/f'cache/fire.{frame:04d}.bgeo.sc'))
            report['frames'].append(dict(frame=frame, elapsed=time.perf_counter()-start))
        if frame%24 == 0:
            print(kind, frame, round(time.perf_counter()-start, 1), flush=True)
    report.update(wallSeconds=time.perf_counter()-start, warnings=solver.warnings())
    (dest/'report.json').write_text(json.dumps(report, indent=2), encoding='utf-8')
    target = out/(kind+'_volume')
    sys.argv = ['export_browser.py', str(dest), '--output', str(target), '--first', '1', '--last', str(last),
        '--stride', str(stride), '--cell-size', str(cell), '--lower', *map(str, lo), '--upper', *map(str, hi),
        '--translation', '0', '0', '0', '--fields', 'density', 'flame', 'fuel_mask', '--field-scales', '5', '1', '2']
    runpy.run_path(str(ROOT/'tools/houdini-fire-test/export_browser.py'), run_name='__main__')
    metadata = json.loads((target/'metadata.json').read_text())
    metadata.update(pyroLook=reference_look, renderProfile='showcase-'+kind+'-v1',
        sourcePosition=layout['sourcePosition'] if kind=='fire' else [0,0,0],
        coordinateSpace='world' if kind=='fire' else 'nozzle-local-positive-z',
        loop=kind=='spray', bakeHipSha256=sha(hip))
    if kind=='fire':
        metadata.update(collision=collision, locationAuditSha256=sha(out/'location-audit.json'))
    else:
        metadata.update(agentColor=[.86,.95,1.], nominalLength=1.3, emission=False)
    (target/'metadata.json').write_text(json.dumps(metadata, indent=2), encoding='utf-8')
    (target/'metadata.sha256').write_text(sha(target/'metadata.json')+'  metadata.json\n', encoding='ascii')
    print('COMPLETE', kind, str(target), flush=True)
