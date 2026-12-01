"""Material-attached, bounded chair-back bend; offline one-way coupling prototype.

Normal Python: prepare. Hython: sources. Existing chair/room assets are read-only.
This is a reduced deformation law, not calibrated structural wood mechanics.
"""
import argparse
import io
import json
import zipfile
from pathlib import Path
import numpy as np
from chair_material_study import OUT as CHAIR, write, sha

OUT = Path('D:/interiorgs_data/houdini-gs/chair116-deform-v1')
SCENE = Path('D:/interiorgs_data/office_01')
FRAMES = 193  # 8 gas seconds, 96 material seconds, starting at ignition


def bend(points, angle, spec):
    """Smooth-root beam: theta(s)=angle*(s/L)^2; exact analytic Jacobian.

    Four-point quadrature integrates the neutral line. Cross sections stay rigid;
    offset fibres stretch/compress. Identity below the attachment plane.
    """
    p = np.asarray(points, dtype=float)
    pivot = np.asarray(spec['pivot']); d = np.asarray(spec['direction'])
    up = np.array([0., 1., 0.]); side = np.cross(up, d)
    length = spec['length']; rel = p-pivot
    s = np.maximum(rel[:, 1], 0); x = rel@d; z = rel@side
    theta = angle*(s/length)**2
    sn, cs = np.sin(theta), np.cos(theta)
    nodes, weights = np.polynomial.legendre.leggauss(4)
    t = s[:, None]*(nodes+1)/2
    integ = s[:, None]*weights/2
    cd = np.sum(integ*np.sin(angle*(t/length)**2), axis=1)
    cy = np.sum(integ*np.cos(angle*(t/length)**2), axis=1)
    radial = cs[:, None]*d-sn[:, None]*up
    tangent = sn[:, None]*d+cs[:, None]*up
    moved = pivot + z[:, None]*side + cd[:, None]*d + cy[:, None]*up + x[:, None]*radial
    stretch = 1-x*2*angle*s/length**2
    jac = (radial[:, :, None]*d[None, None, :] +
           (tangent*stretch[:, None])[:, :, None]*up[None, None, :] +
           np.broadcast_to(np.outer(side, side), (len(p), 3, 3)))
    fixed = p[:, 1] <= pivot[1]
    moved[fixed] = p[fixed]; jac[fixed] = np.eye(3)
    return moved, jac


def decode_sog():
    from PIL import Image
    from scipy.spatial.transform import Rotation
    with zipfile.ZipFile(SCENE/'scene_yup.sog') as z:
        meta = json.loads(z.read('meta.json')); n = meta['count']
        def pixels(name):
            return np.asarray(Image.open(io.BytesIO(z.read(name))).convert('RGBA')).reshape(-1, 4)[:n]
        lo = pixels('means_l.webp')[:, :3].astype('u2'); hi = pixels('means_u.webp')[:, :3].astype('u2')
        q = (hi*256+lo)/65535
        log = np.array(meta['means']['mins'])+q*(np.array(meta['means']['maxs'])-meta['means']['mins'])
        pos = np.sign(log)*np.expm1(abs(log))
        scale = np.exp(np.array(meta['scales']['codebook'])[pixels('scales.webp')[:, :3]])
        encoded = pixels('quats.webp'); abc = (encoded[:, :3]/255-.5)*np.sqrt(2)
        fourth = np.sqrt(np.maximum(0, 1-(abc**2).sum(1)))
        # Same xyzw decode as PlayCanvas 2.21 GSplatSogData iterator.
        rot = np.column_stack((abc, fourth)); mode = encoded[:, 3].astype(int)-252
        for k, order in [(1, [3, 1, 2, 0]), (2, [1, 3, 2, 0]), (3, [1, 2, 3, 0])]:
            rot[mode == k] = rot[mode == k][:, order]
        return meta, pos, Rotation.from_quat(rot).as_matrix(), scale


def prepare():
    from scipy.spatial import cKDTree
    from scipy.spatial.transform import Rotation
    from itertools import permutations
    from scene_surfaces import gaussians
    OUT.mkdir(parents=True, exist_ok=True)
    a = np.load(CHAIR/'material-states.npz'); solid = np.load(CHAIR/'solid.npz')
    pos = solid['position']; back = a['part'] == 'wood_back'
    backcenter = np.average(a['position'][back], axis=0, weights=a['area'][back])
    seatcenter = np.mean(a['position'][a['part'] == 'seat_cover_foam'], axis=0)
    direction = backcenter-seatcenter; direction[1] = 0; direction /= np.linalg.norm(direction)
    pivot = backcenter.copy(); pivot[1] = .52
    spec = dict(schema='material-beam-bend-v1',instance=116,pivot=pivot.tolist(),direction=direction.tolist(),
                length=float(pos[:, 1].max()-.52),maxAngleDegrees=22.,relaxationGasSeconds=.4,
                scope='Assumed laminated backrest, fixed root, reduced irreversible thermal curvature and stiffness loss. No fracture, full elasticity, oxygen or gas-to-solid feedback.')
    # Spatially fixed height bands represent the weakest heated beam section.
    bands = [back & (a['position'][:, 1] >= y) & (a['position'][:, 1] < y+.04)
             for y in np.arange(.54, .78, .04)]
    bands = [m for m in bands if m.any()]
    angles = []; rows = []; angle = 0.; permanent = 0.
    for i in range(FRAMES):
        char = max(float(np.average(a['char'][i, m], weights=a['area'][m])) for m in bands)
        heat = max(float(np.average(np.clip((a['states'][i, m, 0]-350)/400, 0, 1), weights=a['area'][m])) for m in bands)
        remaining = min(float(np.average(a['states'][i, m, 1]/a['states'][0, m, 1], weights=a['area'][m])) for m in bands)
        stiffness = max(.15, remaining**3*(1-.65*char)*(1-.35*heat))
        permanent = max(permanent, 1.2*char)
        target = min(np.deg2rad(22), permanent+np.deg2rad(1)*(1/stiffness-1))
        angle += (target-angle)*(1-np.exp(-1/24/.4))
        angles.append(angle)
        rows.append(dict(frame=i,materialTime=float(a['time'][i]),angleRadians=angle,
                         angleDegrees=float(np.rad2deg(angle)),sectionChar=char,relativeStiffness=stiffness))
    spec['rows'] = rows
    angles = np.array(angles)
    # Reuse the exact original triangle ownership; split vertices preserve other objects.
    c = np.load(OUT.parent/'gs-generalization-v2/chair116-back/collision-map.npz')
    triangles = c['points'][c['faces']]
    gaslo = pos.min(0)-[.45, .08, .45]; gaslo[1] = max(-.02, gaslo[1])
    gashi = pos.max(0)+[.45, 1.4, .45]
    keep = ((triangles.max(1) >= gaslo-.08) & (triangles.min(1) <= gashi+.08)).all(1)
    triangles = triangles[keep]; selected = c['selected'][keep]
    cp = triangles.reshape(-1, 3); cmask = np.repeat(selected, 3)
    np.savez_compressed(OUT/'collision-rest.npz',position=cp,selected=cmask)
    np.savez_compressed(OUT/'surface-rest.npz',position=pos,normal=solid['normal'],patch=solid['materialPatch'])
    # Bind motion to reliable SOG semantic identities, independently of char mapping.
    meta, gs, rotations, scales = decode_sog()
    original = gaussians(SCENE/'3dgs_explicit.ply'); ids = np.load(SCENE/'semantic_bridge_all/gaussian_instance_ids.npy')
    dist, near = cKDTree(original).query(gs, k=2); owner = ids[near[:, 0]]
    confident = (dist[:, 0] < .003) & ((owner == ids[near[:, 1]]) | (dist[:, 1] > dist[:, 0]+.002))
    candidates = np.flatnonzero((owner == 116) & confident & (gs[:, 1] > pivot[1]))
    distance, _ = cKDTree(pos).query(gs[candidates])
    moving = candidates[distance < .08]
    n = len(moving); w = 1024; h = (len(gs)+w-1)//w
    mapping = np.zeros(w*h, '<f4'); mapping[moving] = np.arange(n)+1
    (OUT/'motion-map.bin').write_bytes(mapping.tobytes())
    poses = np.zeros((FRAMES, n, 3, 4), '<f4')
    min_det = 1.; max_cov_error = 0.; max_displacement = 0.
    previous = rotations[moving].copy(); perms = np.array(list(permutations(range(3))))
    with (OUT/'surface-motion.bin').open('wb') as surface_file:
        for i, theta in enumerate(angles):
            moved, f = bend(gs[moving], theta, spec)
            surf, sf = bend(pos, theta, spec); surface_file.write(surf.astype('<f4').tobytes())
            _, cf = bend(cp[cmask], theta, spec)
            min_det = min(min_det, float(np.linalg.det(f).min()), float(np.linalg.det(sf).min()), float(np.linalg.det(cf).min()))
            max_displacement = max(max_displacement, float(np.linalg.norm(moved-gs[moving], axis=1).max()))
            cov_factor = (f@rotations[moving])*scales[moving, None, :]
            cov = cov_factor@np.swapaxes(cov_factor, 1, 2)
            if i == 0:
                basis = previous.copy(); values = scales[moving]**2
            else:
                values, basis = np.linalg.eigh(cov)
                dots = np.swapaxes(previous, 1, 2)@basis
                scores = np.stack([np.abs(dots[:, np.arange(3), p]).sum(1) for p in perms], axis=1)
                order = perms[scores.argmax(1)]
                values = np.take_along_axis(values, order, axis=1)
                basis = np.take_along_axis(basis, order[:, None, :], axis=2)
                signs = np.where(np.sum(basis*previous, axis=1) < 0, -1., 1.)
                basis *= signs[:, None, :]
                bad = np.linalg.det(basis) < 0; basis[bad, :, 2] *= -1
            quat = Rotation.from_matrix(basis).as_quat()
            if i:
                flip = (quat*poses[i-1, :, 1]).sum(1) < 0; quat[flip] *= -1
            poses[i, :, 0, :3] = moved; poses[i, :, 1] = quat
            poses[i, :, 2, :3] = np.sqrt(np.maximum(values, 1e-20))
            previous = basis
            rebuilt = (basis*values[:, None, :])@np.swapaxes(basis, 1, 2)
            max_cov_error = max(max_cov_error, float((np.linalg.norm(rebuilt-cov, axis=(1, 2))/np.maximum(np.linalg.norm(cov, axis=(1, 2)), 1e-20)).max()))
    (OUT/'motion-poses.bin').write_bytes(poses.tobytes())
    # Keep original surface/material IDs and start from the original rest state.
    import shutil
    shutil.copy2(CHAIR/'damage-map.bin', OUT/'damage-map.bin')
    fuel = np.fromfile(CHAIR/'damage-fuel.bin', '<f4').reshape(-1, len(pos))[:FRAMES]
    (OUT/'damage-fuel.bin').write_bytes(fuel.tobytes())
    damage = json.loads((CHAIR/'damage.json').read_text())
    motion = dict(schema='gs-baked-deformation-v1',frames=FRAMES,count=n,width=128,
                  mapFile='motion-map.bin',mapHash=sha(OUT/'motion-map.bin'),
                  posesFile='motion-poses.bin',posesHash=sha(OUT/'motion-poses.bin'),
                  layout='float32 [frame,movingGaussian,position/xyzwRotation/scale,RGBA]',
                  surfaceFile='surface-motion.bin',surfaceHash=sha(OUT/'surface-motion.bin'),
                  maxDisplacementM=max_displacement,beam=spec)
    damage.update(frames=FRAMES,rows=damage['rows'][:FRAMES],fuelHash=sha(OUT/'damage-fuel.bin'),motion=motion,
                  geometryStatic=False,rules='Material IDs stay in rest space; baked centers and F covariance F^T follow the beam. Alpha unchanged.')
    write(OUT/'damage.json', damage)
    debug = json.loads((CHAIR/'solid-debug.json').read_text())
    b = np.fromfile(CHAIR/'solid-debug.bin', 'u1').reshape(-1, len(pos), 2)[:FRAMES]
    (OUT/'solid-debug.bin').write_bytes(b.tobytes())
    debug.update(frames=FRAMES,sha256=sha(OUT/'solid-debug.bin'),motion=None,bakedMotion=motion,owner=[116]*len(pos))
    write(OUT/'solid-debug.json', debug)
    spec.update(gasLower=gaslo.tolist(),gasUpper=gashi.tolist(),sourceMaterialHash=sha(CHAIR/'material-states.npz'))
    write(OUT/'beam.json', spec)
    # Meaningful geometry checks: fixed root, no inversion, exact covariance pushforward.
    assert min_det > .35 and max_cov_error < 1e-8 and 0 < max_displacement < .18
    assert np.array_equal(bend(pos, angles[-1], spec)[0][pos[:, 1] <= pivot[1]], pos[pos[:, 1] <= pivot[1]])
    probe = gs[moving][::max(1, n//50)]; _, jac = bend(probe, angles[-1], spec)
    numeric = np.stack([(bend(probe+np.eye(3)[j]*1e-5, angles[-1], spec)[0]-bend(probe-np.eye(3)[j]*1e-5, angles[-1], spec)[0])/2e-5 for j in range(3)], axis=2)
    jac_error = float(abs(numeric-jac).max()); assert jac_error < 1e-5
    checks = dict(passed=True,frames=FRAMES,gasSeconds=(FRAMES-1)/24,materialSeconds=float(a['time'][FRAMES-1]),
                  movingGaussians=n,excludedBackCandidates=int(len(candidates)-n),unrelatedGaussiansMoved=0,
                  colliderFaces=len(triangles),movingColliderVertices=int((cmask & (cp[:, 1] > pivot[1])).sum()),maxAngleDegrees=rows[-1]['angleDegrees'],
                  maxDisplacementM=max_displacement,minJacobianDet=min_det,maxCovarianceRelativeError=max_cov_error,
                  maxJacobianFiniteDifferenceError=jac_error,rootFixed=True,gasToSolidFeedback=False)
    write(OUT/'verification.json', checks); print(json.dumps(checks, indent=2), flush=True)


def sources():
    import hou
    from chair_surface_patches import coherent_noise
    fem=(OUT/'fem-kinematics.npz').exists()
    if fem:
        from fem_binding import BakedFEM
        deform=BakedFEM(OUT);spec=json.loads((OUT/'mechanics.json').read_text());angles=list(range(FRAMES))
    else:
        spec = json.loads((OUT/'beam.json').read_text()); angles = [r['angleRadians'] for r in spec['rows']];deform=bend
    a = np.load(CHAIR/'material-states.npz'); s = np.load(CHAIR/'solid.npz')
    pos = s['position']; normal = s['normal']; patch = s['materialPatch']
    c = np.load(OUT/'collision-rest.npz'); cp = c['position']; selected = c['selected']
    dx = .018; bounds = np.concatenate([deform(pos, t, spec)[0] for t in angles[::8]+[angles[-1]]])
    lo = np.floor((bounds.min(0)-.09)/dx)*dx; dims = np.ceil((bounds.max(0)+.09-lo)/dx).astype(int); hi = lo+dims*dx
    count = np.bincount(patch, minlength=len(a['area'])); area = a['area'][patch]/count[patch]
    for name in ['sources', 'collision']:(OUT/name).mkdir(exist_ok=True)
    cg = hou.Geometry(); cg.createPoints(cp.tolist())
    # Triangle topology is constant, so TimeBlend can interpolate subframe P and v.
    cg.createPolygons(np.arange(len(cp)).reshape(-1, 3).tolist())
    cg.addAttrib(hou.attribType.Point, 'v', (0., 0., 0.))
    previous = cp.copy(); rows = []; max_velocity = 0.; worst_budget = 0.
    for i, theta in enumerate(angles):
        moved, jac = deform(pos, theta, spec)
        norm = np.linalg.solve(np.swapaxes(jac, 1, 2), normal[..., None])[..., 0]
        norm /= np.linalg.norm(norm, axis=1)[:, None]
        # Release stays attached to rest-patch area; normals and locations follow F.
        fields = a['states'][i, patch]; active = (a['firstIgnition'][patch] >= 0) & (a['time'][i] >= a['firstIgnition'][patch])
        hrr = fields[:, 5]*active
        n = .8*coherent_noise(pos-pos.min(0), i/24, .15, .65, 71231)+.2*coherent_noise(pos-pos.min(0), i/24, .065, .32, 9173)
        v = np.clip((n-.30)/.38, 0, 1); mod = .002+(v*v*(3-2*v))**4*4
        changed = hrr*mod; target = float(hrr@area)
        if changed@area > 0:changed *= target/(changed@area)
        worst_budget = max(worst_budget, abs(changed@area-target)/max(target, 1))
        multiplier = np.divide(changed, hrr, out=np.ones_like(changed), where=hrr > 0)
        indices = []; weights = []; cols = []
        for offset in [-.022, .022]:
            q = (moved+norm*offset-lo)/dx-.5; base = np.floor(q).astype(int); frac = q-base
            for bits in np.ndindex(2, 2, 2):
                b = np.array(bits); ix = base+b
                assert ((ix >= 0) & (ix < dims)).all()
                indices.extend((ix[:, 2]*dims[1]+ix[:, 1])*dims[0]+ix[:, 0])
                cols.extend(np.arange(len(pos))); weights.extend(np.prod(np.where(b, frac, 1-frac), axis=1)*.5*area/dx**2)
        indices = np.array(indices); cols = np.array(cols); weights = np.array(weights)
        def raster(v):return np.bincount(indices, weights=weights*v[cols], minlength=int(np.prod(dims))).astype('f4')
        energy = raster(changed/200000); fuel = np.minimum(energy, .85)
        fresh = np.clip(fuel/.012, 0, 1); fresh = .8*fresh*fresh*(3-2*fresh)
        g = hou.Geometry(); g.addAttrib(hou.attribType.Prim, 'name', '')
        for name, grid in [('fuel', fuel), ('fuel_mask', fresh), ('temperature', np.minimum(energy*1.2, .8)), ('density', raster(fields[:, 10]/.004*active*multiplier))]:
            vol = g.createVolume(*map(int, dims), hou.BoundingBox(*(lo.tolist()+hi.tolist())))
            vol.setAttribValue('name', name); vol.setAllVoxelsFromString(grid.astype('f4').tobytes())
        g.saveToFile(str(OUT/f'sources/source.{i+1:04d}.bgeo.sc'))
        current = cp.copy(); current[selected] = deform(cp[selected], theta, spec)[0]
        velocity = (current-previous)*24; previous = current.copy()
        assert np.array_equal(current[~selected], cp[~selected])
        max_velocity = max(max_velocity, float(np.linalg.norm(velocity, axis=1).max()))
        cg.setPointFloatAttribValues('P', current.astype('f4').ravel().tolist())
        cg.setPointFloatAttribValues('v', velocity.astype('f4').ravel().tolist())
        cg.saveToFile(str(OUT/f'collision/collision.{i+1:04d}.bgeo.sc'))
        burning = s['burning'][i]; release = hrr*area
        rows.append(dict(frame=i+1,solidIndex=i,modelTime=float(a['time'][i]),burning=int(burning.sum()),outsideSeed=int(burning[~s['seed']].sum()),
                         lower=int(burning[s['lower']].sum()),sourceSum=float(fuel.sum()),hrrW=target,
                         centroid=(np.average(moved, axis=0, weights=release) if target > 0 else moved.mean(0)).tolist(),damage=0))
        if i % 24 == 0:print('DEFORM SOURCES', i+1, flush=True)
    manifest = json.loads((CHAIR/'source_manifest.json').read_text())
    manifest.update(source=str(OUT/'sources'),frames=FRAMES,rows=rows,dynamic=True,
                    collisionPath=str(OUT/'collision/collision.$F4.bgeo.sc'),collisionVelocity=True,
                    gasLower=spec['gasLower'],gasUpper=spec['gasUpper'],deformation=(dict(method='thermal-fem',mechanicsFile='mechanics.json',maxDisplacementM=spec['maxDisplacementM']) if fem else dict(beamFile='beam.json',maxAngleDegrees=spec['rows'][-1]['angleDegrees'])),
                    note='Rest-space material history -> bounded beam -> co-moving GS/source/collider -> newly solved Pyro. One-way, 12x material clock; no fracture or gas-to-solid feedback.')
    if fem:manifest['note']='Two-face layered heating -> nonlinear Hex8 equilibrium -> co-moving GS/source/collider -> new Pyro. Assumed material, one-way replayed heat input, 12x material clock; no fracture/contact/gas-to-solid feedback.'
    write(OUT/'source_manifest.json', manifest)
    checks = json.loads((OUT/'verification.json').read_text()); checks.update(maxColliderVelocityMps=max_velocity,maxSurfaceReleaseRelativeError=worst_budget,
                                                                                  unchangedUnrelatedCollider=True,dynamicSourceFrames=FRAMES)
    write(OUT/'verification.json', checks); print('SOURCE COMPLETE', checks, flush=True)


def package():
    import sys
    import runpy
    report = json.loads((OUT/'pyro/report.json').read_text()); manifest = report['solid_source']
    fields = ['density', 'flame', 'fuel_mask']
    scales = [report['fieldRanges'][k][1]*1.01 for k in fields]
    sys.argv = ['export_browser.py', str(OUT/'pyro'), '--first', '1', '--last', str(FRAMES), '--stride', '2',
                '--cell-size', '.025', '--output', str(OUT/'volume'), '--lower', *map(str, manifest['gasLower']),
                '--upper', *map(str, manifest['gasUpper']), '--translation', '0', '0', '0', '--fields', *fields,
                '--field-scales', *map(str, scales), '--bake-hip', str(OUT/'pyro/chair_material.hipnc'), '--display-exposure', '.5']
    runpy.run_path(str(Path(__file__).with_name('export_browser.py')), run_name='__main__')


def verify():
    meta = json.loads((OUT/'volume/metadata.json').read_text()); d = json.loads((OUT/'damage.json').read_text())
    expected = int(np.prod(meta['dimensions']))*4
    assert len(meta['frames']) == 97 and meta['fps'] == 12
    for i, frame in enumerate(meta['frames']):
        file = OUT/'volume'/frame['file']
        assert file.stat().st_size == expected and sha(file) == frame['sha256']
        assert max(frame['clippedFraction']) == 0
        assert meta['gsNative']['rows'][i]['solidIndex'] == frame['sourceFrame']-1 == i*2
    m = d['motion']
    for file, hashkey in [(m['mapFile'], 'mapHash'), (m['posesFile'], 'posesHash'), (m['surfaceFile'], 'surfaceHash')]:
        assert sha(OUT/file) == m[hashkey]
    poses = np.fromfile(OUT/m['posesFile'], '<f4').reshape(FRAMES, m['count'], 3, 4)
    assert np.isfinite(poses).all() and (poses[:, :, 2, :3] > 0).all()
    assert np.max(abs(np.linalg.norm(poses[:, :, 1], axis=2)-1)) < 1e-6
    assert np.min((poses[:-1, :, 1]*poses[1:, :, 1]).sum(2)) > .5
    report = json.loads((OUT/'pyro/report.json').read_text()); assert not report['warnings']
    assert report['parameters']['col_animategeo'] == report['parameters']['col_usevolumevelocity'] == 1
    assert report['fieldRanges']['flame'][1] > .1
    checks = json.loads((OUT/'verification.json').read_text())
    collider = np.load(OUT/'collision-rest.npz')
    checks['movingColliderVertices'] = int((collider['selected'] & (collider['position'][:, 1] > m['beam']['pivot'][1])).sum())
    checks.update(browserFrames=97,browserFps=12,allFrameHashesVerified=True,maxExportClipping=0,
                  pyroWallSeconds=report['wall_seconds'],pyroWarnings=report['warnings'],
                  poseQuaternionsContinuous=True,totalMiB=sum(f.stat().st_size for f in OUT.rglob('*') if f.is_file())/2**20,
                  implementationHash=sha(Path(__file__)),visualAcceptance='Pending user inspection',
                  limitations=['One-way material to mechanics to gas; no gas feedback', 'Reduced assumed beam law',
                               'Static approximate relighting proxy; no moving robot collider or thermal export',
                               'No fracture, surface creation, opacity deletion, or SH rotation'])
    write(OUT/'verification.json', checks); print(json.dumps(checks, indent=2), flush=True)


if __name__ == '__main__':
    p = argparse.ArgumentParser(); p.add_argument('stage', choices=['prepare', 'sources', 'package', 'verify']); args = p.parse_args()
    globals()[args.stage]()
