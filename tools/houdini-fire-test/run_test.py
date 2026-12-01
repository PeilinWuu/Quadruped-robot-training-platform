"""Run with Houdini hython. Independent, non-commercial CPU Pyro smoke test."""
import ctypes
import argparse
import json
import time
from pathlib import Path

import hou

parser = argparse.ArgumentParser()
parser.add_argument('--voxel-size', type=float, default=0.08)
parser.add_argument('--frames', type=int, default=48)
parser.add_argument('--profile', choices=['baseline', 'broken-source', 'room', 'table-fire'], default='baseline')
parser.add_argument('--collision-ply', type=Path)
parser.add_argument('--solid-source', type=Path, help='solid source_manifest.json; replaces the entire geometric emitter')
parser.add_argument('--domain-lower',type=float,nargs=3)
parser.add_argument('--domain-upper',type=float,nargs=3)
args = parser.parse_args()

ROOT = Path('D:/interiorgs_data/houdini-fire-test') / time.strftime('%Y%m%d-%H%M%S')
ROOT.mkdir(parents=True, exist_ok=False)
(ROOT / 'cache').mkdir()
print('OUTPUT ' + str(ROOT), flush=True)

class Memory(ctypes.Structure):
    _fields_ = [('cb', ctypes.c_ulong), ('PageFaultCount', ctypes.c_ulong)] + [(n, ctypes.c_size_t) for n in ('PeakWorkingSetSize', 'WorkingSetSize', 'QuotaPeakPagedPoolUsage', 'QuotaPagedPoolUsage', 'QuotaPeakNonPagedPoolUsage', 'QuotaNonPagedPoolUsage', 'PagefileUsage', 'PeakPagefileUsage')]

def memory():
    m = Memory()
    m.cb = ctypes.sizeof(m)
    handle = ctypes.windll.kernel32.GetCurrentProcess
    handle.restype = ctypes.c_void_p
    fn = ctypes.windll.psapi.GetProcessMemoryInfo
    fn.argtypes = [ctypes.c_void_p, ctypes.POINTER(Memory), ctypes.c_ulong]
    if not fn(handle(), ctypes.byref(m), m.cb):
        raise ctypes.WinError()
    return dict(working_set_mib=m.WorkingSetSize / 2**20, peak_working_set_mib=m.PeakWorkingSetSize / 2**20)

hou.hipFile.clear(suppress_save_prompt=True)
hou.setFps(24)
hou.playbar.setFrameRange(1, args.frames)
hou.playbar.setPlaybackRange(1, args.frames)
obj = hou.node('/obj').createNode('geo', 'CPU_PYRO_TEST')
sphere = obj.createNode('sphere', 'emitter')
sphere.parmTuple('rad').set((0.32, 0.16, 0.32))
sphere.parmTuple('t').set((0, 0.22, 0))
fog = obj.createNode('isooffset', 'source_fog')
fog.setInput(0, sphere)
fog.parm('output').set('fogvolume')
fog.parm('uniformsamples').set('size')
fog.parm('divsize').set(args.voxel_size * 0.75)
fog.parm('name').set('density')
noise = obj.createNode('volumewrangle', 'animated_source')
noise.setInput(0, fog)
noise.parm('snippet').set('f@density *= fit(noise(@P*9 + set(0,-@Time*2,0)),0,1,0.35,1.0);')
if args.profile in ('broken-source', 'room', 'table-fire'):
    sphere.parmTuple('rad').set((0.48, 0.10, 0.36))
    sphere.parmTuple('t').set((0, 0.13, 0))
    noise.parm('snippet').set('float n = noise(@P*16 + set(@Time*0.7,-@Time*3,0)); f@density *= smooth(0.32,0.68,n) * (0.8+0.2*sin(@Time*7));')
if args.profile == 'table-fire':
    sphere.parmTuple('rad').set((0.24, 0.09, 0.22))
    sphere.parmTuple('t').set((-0.24, 0.17, 0.02))
merge = obj.createNode('merge', 'source_fields')
for i, (name, scale) in enumerate([('density', 0.35), ('temperature', 1.5), ('burn', 1.0)]):
    mul = obj.createNode('volumewrangle', 'scale_' + name)
    mul.setInput(0, noise)
    mul.parm('snippet').set('f@density *= %s;' % scale)
    rename = obj.createNode('name', name)
    rename.setInput(0, mul)
    rename.parm('name1').set(name)
    merge.setInput(i, rename)
solver = obj.createNode('pyrosolver', 'sparse_pyro_CPU')
solver.setInput(0, merge)
solid_manifest = None
if args.solid_source:
    solid_manifest = json.loads(args.solid_source.read_text())
    if args.frames != solid_manifest['frames']:
        raise ValueError('Frame count must match solid source manifest')
    source_file = obj.createNode('file', 'OBJECT_MASS_LOSS_SOURCE')
    source_file.parm('file').set(solid_manifest['source'].replace('\\','/')+'/source.$F4.bgeo.sc')
    solver.setInput(0, source_file)
    # Delete the unused emitter branch so a saved scene cannot silently use it.
    for node in list(obj.children()):
        if node not in (solver, source_file): node.destroy()
solver.setParms(dict(divsize=args.voxel_size, opencl=0, cachemaxsize=512, clampsize=1,
    maxsizex=4, maxsizey=5, maxsizez=4, ty=2.4, substeps=2,
    enable_disturbance=1, disturbance=1.0, enable_turbulence=1,
    turbulence=0.4, turbulence_swirlsize=0.35, flames_lifespan=0.3,
    soot_doemit=1, soot_amount=0.5, temperature_doadd=0,
    temperature_amount=0.8, buoyancylift=0.2))
if args.profile in ('broken-source', 'room', 'table-fire'):
    solver.setParms(dict(disturbance=1.6, disturbance_blocksize=0.08,
        turbulence=0.65, turbulence_swirlsize=0.22, flames_lifespan=0.42,
        dissipation=0.22, tempcooling=0.8, soot_amount=0.3))
if args.profile in ('room', 'table-fire'):
    solver.setParms(dict(turbulence=1.1, turbulence_swirlsize=0.35,
        turbulence_usecontrol=0, disturbance=2.2, disturbance_blocksize=0.12,
        flames_lifespan=0.55, buoyancylift=0.12, enable_terminal_velocity=1,
        terminal_velocity=3.0, dissipation=0.14, tempcooling=0.65,
        maxsizex=3, maxsizey=3.8, maxsizez=3, ty=1.35, soot_amount=0.6))
if args.profile == 'table-fire':
    solver.setParms(dict(buoyancylift=0.35, flames_lifespan=0.2,
        turbulence=1.5, turbulence_swirlsize=0.18, disturbance=3.0,
        disturbance_blocksize=0.06, tempcooling=0.45, soot_amount=0.45))
if solid_manifest and solid_manifest.get('schema')=='scene-to-pyro-v1':
    solver.setParms(dict(buoyancylift=.7,flames_lifespan=.35,turbulence=.9,
        disturbance=1.5,disturbance_blocksize=.05,soot_amount=.3))
    if solid_manifest.get('densitySource')=='material-soot-flux':
        # Density is already sourced from the material-specific released soot.
        # Do not add a second generic soot term from the flame field.
        solver.parm('soot_doemit').set(0)
if args.domain_lower is not None and args.domain_upper is not None:
    lo,hi=args.domain_lower,args.domain_upper
    solver.setParms(dict(maxsizex=hi[0]-lo[0],maxsizey=hi[1]-lo[1],maxsizez=hi[2]-lo[2],
        tx=(lo[0]+hi[0])/2,ty=(lo[1]+hi[1])/2,tz=(lo[2]+hi[2])/2))
if args.collision_ply:
    collision = obj.createNode('file', 'GS_reconstructed_collision')
    collision.parm('file').set(args.collision_ply.resolve().as_posix())
    sdf = obj.createNode('vdbfrompolygons', 'thin_shell_from_open_mesh')
    sdf.setInput(0, collision)
    sdf.setParms(dict(voxelsize=args.voxel_size, unsigneddist=1,
        distancename='collision', exteriorbandvoxels=6))
    shell = obj.createNode('volumewrangle', 'collision_shell')
    shell.setInput(0, sdf)
    shell_width = solid_manifest.get('collisionShellM', .04) if solid_manifest else .04
    shell.parm('snippet').set('f@collision -= %s;' % shell_width)
    solver.setInput(1, shell)
    solver.setParms(dict(col_type=1, col_animategeo=0, col_divsize=args.voxel_size))
    shell.geometry().saveToFile(str(ROOT/'collision.vdb'))
vdb = obj.createNode('convertvdb', 'export_vdb')
vdb.setInput(0, solver)
vdb.parm('conversion').set('vdb')
cache = obj.createNode('file', 'cached_playback')
cache.parm('file').set(str(ROOT / 'cache/fire.$F4.bgeo.sc').replace('\\', '/'))
bake = obj.createNode('pyrobakevolume', 'fire_and_smoke_display')
bake.setInput(0, cache)
bake.setParms(dict(enablefire=1, firek_volumename='flame', kfire=8,
    firecolormode=1, firetemp0=800, firetemp1=1800, densityscale=1.5))
bake.parmTuple('smokecolor').set((0.18, 0.18, 0.18))
bake.setDisplayFlag(True)
bake.setRenderFlag(True)
obj.layoutChildren()
report = dict(houdini=hou.applicationVersionString(), license=str(hou.licenseCategory()),
    solver_parameters={k:solver.parm(k).eval() for k in ['soot_doemit','soot_amount','flames_lifespan','buoyancylift','turbulence','disturbance','divsize']},
    profile=args.profile,
    solid_source=solid_manifest,
    collision=str(args.collision_ply) if args.collision_ply else None,
    voxel_size=args.voxel_size, fps=24, frames=[], opencl=False,
    scope='GS-surface-driven visual gas simulation when a solid source is supplied. Gas fields are not calibrated physical units; solid time is accelerated independently of gas time.')
start = time.perf_counter()
for frame in range(1, args.frames + 1):
    tick = time.perf_counter()
    hou.setFrame(frame)
    geo = solver.geometry()
    geo.saveToFile(str(ROOT / ('cache/fire.%04d.bgeo.sc' % frame)))
    row = dict(frame=frame, seconds=time.perf_counter()-tick, primitives=len(geo.prims()), **memory())
    report['frames'].append(row)
    print(json.dumps(row), flush=True)
    if solver.errors():
        raise RuntimeError(solver.errors())
vdb_path = ROOT / ('fire.%04d.vdb' % args.frames)
vdb.geometry().saveToFile(str(vdb_path))
report['wall_seconds'] = time.perf_counter()-start
report['solver_warnings'] = solver.warnings()
report['cache_bytes'] = sum(p.stat().st_size for p in (ROOT / 'cache').iterdir())
report['vdb_bytes'] = vdb_path.stat().st_size
report['fields'] = [p.attribValue('name') for p in solver.geometry().prims()]
bake.cook(force=True)
report['display_errors'] = bake.errors()
hou.hipFile.save(str(ROOT / 'pyro_test.hipnc'))
(ROOT / 'report.json').write_text(json.dumps(report, indent=2), encoding='utf-8')
print('COMPLETE ' + str(ROOT), flush=True)
