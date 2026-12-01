"""Office GS mesh collision audit; no production collision handlers are used.

Run with the existing fire_gaussian_win Python environment. Units follow the
asset's existing metre convention; reference boxes are annotations, not truth.
"""
import argparse
import csv
import hashlib
import importlib.util
import json
import math
import time
from pathlib import Path

import numpy as np
import open3d as o3d
from scipy.spatial import cKDTree
from matplotlib.path import Path as PolygonPath


def json_write(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False), encoding='utf-8')


def inside_rooms(points, rooms):
    return np.logical_or.reduce([PolygonPath(np.array(r['profile'])*[1, -1]).contains_points(points) for r in rooms])


def rotation(yaw):
    c, s = math.cos(yaw), math.sin(yaw)
    return np.array([[c, 0, -s], [0, 1, 0], [s, 0, c]])


def triangle_box_mask(triangles, half):
    """Exact SAT intersection of local triangles and an origin-centred AABB.

    Closed-boundary intersection; triangles may be wholly inside the box.
    Axes: three box axes, triangle normal, nine edge/box-axis cross products.
    """
    if not len(triangles):
        return np.zeros(0, dtype=bool)
    alive = np.all(triangles.min(axis=1) <= half+1e-8, axis=1) & np.all(triangles.max(axis=1) >= -half-1e-8, axis=1)
    edges = np.roll(triangles, -1, axis=1)-triangles
    axes = [np.cross(edges[:, 0], edges[:, 1])]
    for edge in range(3):
        for basis in np.eye(3):
            axes.append(np.cross(edges[:, edge], basis))
    for axis in axes:
        projection = np.einsum('nij,nj->ni', triangles, axis)
        radius = np.abs(axis) @ half
        alive &= (projection.min(axis=1) <= radius+1e-8) & (projection.max(axis=1) >= -radius-1e-8)
    return alive


class MeshCollider:
    def __init__(self, mesh):
        self.triangles = np.asarray(mesh.vertices)[np.asarray(mesh.triangles)].astype(np.float32)
        self.centres = self.triangles.mean(axis=1)
        self.maximum_radius = float(np.linalg.norm(self.triangles-self.centres[:, None], axis=2).max())
        self.tree = cKDTree(self.centres)
        self.timings = []

    def overlap(self, centre, half, yaw=0):
        start = time.perf_counter()
        centre, half = np.asarray(centre), np.asarray(half)
        ids = np.asarray(self.tree.query_ball_point(centre, np.linalg.norm(half)+self.maximum_radius+1e-6), dtype=int)
        tri = (self.triangles[ids]-centre) @ rotation(yaw)
        contact = ids[triangle_box_mask(tri, half)]
        self.timings.append((time.perf_counter()-start)*1000)
        return contact

    def translate(self, start, end, half, yaw):
        """Exact swept-box volume for translation along its local X axis."""
        start, end, half = np.array(start), np.array(end), np.array(half)
        delta_local = (end-start) @ rotation(yaw)
        if np.linalg.norm(delta_local[1:]) > 1e-6:
            raise ValueError('Translation must be parallel to local X')
        return self.overlap((start+end)/2, half+[abs(delta_local[0])/2, 0, 0], yaw)

    def contact_position(self, triangle_id, centre, half, yaw):
        """Centroid of triangle clipped to the query box (not triangle centroid)."""
        centre, half = np.array(centre), np.array(half)
        polygon = list((self.triangles[triangle_id]-centre) @ rotation(yaw))
        for axis in range(3):
            for sign in [-1, 1]:
                clipped = []
                for a, b in zip(polygon, polygon[1:]+polygon[:1]):
                    da, db = sign*a[axis]-half[axis], sign*b[axis]-half[axis]
                    if da <= 1e-8:
                        clipped.append(a)
                    if (da <= 0) != (db <= 0):
                        clipped.append(a+(b-a)*(da/(da-db)))
                polygon = clipped
                if not polygon:
                    # Numerical boundary-only SAT hit; label as representative.
                    return self.centres[triangle_id].tolist()
        return (np.mean(polygon, axis=0) @ rotation(yaw).T+centre).tolist()


def self_test():
    # Thin vertical surface crossing a whole moving body even when neither
    # endpoint overlaps; also a separated triangle and a rotated box.
    triangle = np.array([[[0, -.2, -.2], [0, .2, -.2], [0, 0, .2]]])
    assert triangle_box_mask(triangle, np.array([.1, .3, .3]))[0]
    assert not triangle_box_mask(triangle+[2, 0, 0], np.array([.1, .3, .3]))[0]
    assert triangle_box_mask(np.array([[[0, 0, 0], [.01, 0, 0], [0, .01, 0]]]), np.ones(3))[0]
    mesh = o3d.geometry.TriangleMesh(o3d.utility.Vector3dVector(triangle[0]), o3d.utility.Vector3iVector([[0, 1, 2]]))
    collider = MeshCollider(mesh)
    half = [.05, .1, .1]
    assert not len(collider.overlap([-.5, 0, 0], half))
    assert not len(collider.overlap([.5, 0, 0], half))
    assert len(collider.translate([-.5, 0, 0], [.5, 0, 0], half, 0)) == 1
    assert len(collider.translate([0, 0, -.5], [0, 0, .5], half, math.pi/2)) == 1
    # Broad phase versus brute-force SAT for rotated boxes (deterministic).
    rng = np.random.default_rng(714)
    vertices = rng.uniform(-1, 1, (300, 3))
    m = o3d.geometry.TriangleMesh(o3d.utility.Vector3dVector(vertices), o3d.utility.Vector3iVector(np.arange(300).reshape(-1, 3)))
    collider = MeshCollider(m)
    for _ in range(15):
        centre, half, yaw = rng.uniform(-1, 1, 3), rng.uniform(.03, .4, 3), rng.uniform(-math.pi, math.pi)
        got = set(collider.overlap(centre, half, yaw))
        expected = set(np.where(triangle_box_mask((collider.triangles-centre) @ rotation(yaw), half))[0])
        assert got == expected
    return 'passed: basic separation/intersection, contained triangle, thin-wall translation, rotated sweep, 15 broad-phase comparisons'


def ground_audit(scene, structure, catalog, output):
    xs, zs = np.arange(-2.6, 9.9, .05), np.arange(-2.6, 7.4, .05)
    xx, zz = np.meshgrid(xs, zs)
    xz = np.stack([xx.ravel(), zz.ravel()], axis=-1)
    in_room = inside_rooms(xz, structure['rooms'])
    candidate = in_room.copy()
    # Nominal exposed floor only, excluding bounding boxes of low furniture.
    # This intentionally does not assert the remaining area is traversable.
    for obj in catalog:
        lo, hi = np.array(obj['bbox_min']), np.array(obj['bbox_max'])
        if lo[2] >= .55 or hi[2] <= .06 or obj['object_name'] in ['floor mold']:
            continue
        candidate &= ~((xz[:, 0] >= lo[0]-.05) & (xz[:, 0] <= hi[0]+.05)
                       & (xz[:, 1] >= -hi[1]-.05) & (xz[:, 1] <= -lo[1]+.05))
    points = xz[candidate]
    # Nine vertical probes in a 4 cm square are a support proxy, not foot dynamics.
    offsets = np.array([(dx, dz) for dx in [-.02, 0, .02] for dz in [-.02, 0, .02]])
    sampled = points[:, None]+offsets
    origins = np.stack([sampled[..., 0], np.full(sampled.shape[:-1], .25), sampled[..., 1]], axis=-1)
    rays = np.concatenate([origins, np.broadcast_to([0, -1, 0], origins.shape)], axis=-1).astype(np.float32)
    hit = scene.cast_rays(o3d.core.Tensor(rays.reshape(-1, 6)))
    t = hit['t_hit'].numpy().reshape(-1, 9)
    finite = np.isfinite(t)
    heights = .25-t
    near = finite & (np.abs(heights) <= .05)
    spread = np.full(len(points), np.inf)
    complete = finite.all(1)
    spread[complete] = np.ptp(heights[complete], axis=1)
    status = np.full(len(points), 'supported', dtype=object)
    status[~near.all(1)] = 'height_or_gap'
    status[~finite.all(1)] = 'missing_surface'
    status[near.all(1) & (spread > .03)] = 'rough_patch'
    # Retain all coordinates, raw per-ray outcomes, and explicit null misses.
    with (output/'ground.csv').open('w', newline='', encoding='utf-8') as handle:
        writer = csv.writer(handle)
        writer.writerow(['x', 'z', 'status', 'centre_height', 'hit_count', 'near_floor_count', 'patch_height_range'])
        for p, s, heights_row, f, n, d in zip(points, status, heights, finite, near, spread):
            writer.writerow([*p, s, float(heights_row[4]) if f[4] else '', int(f.sum()), int(n.sum()), float(d) if np.isfinite(d) else ''])
    np.savez_compressed(output/'ground_raw.npz', points=points, ray_t=t, status=status.astype(str))
    counts = {s: int(np.count_nonzero(status == s)) for s in ['supported', 'rough_patch', 'height_or_gap', 'missing_surface']}
    report = dict(spacing=.05, nominal_floor_height=0, candidate_count=len(points), counts=counts,
                  supported_fraction=counts['supported']/len(points),
                  footprint='nine probes in 4cm square; 25cm start height; |height| <= 5cm; range <= 3cm',
                  candidate_definition='room polygons minus low-object annotation bounding boxes expanded 5cm; not verified free space')
    return report, points, status


def obstacle_audit(scene, boxes, structure, output):
    rays, records = [], []
    for box in boxes:
        if box['id'].endswith('-top'):
            continue
        wall = box['id'].startswith('wall')
        c, s = math.cos(box['yaw']), math.sin(box['yaw'])
        axes = np.array([[c, s], [-s, c]])
        faces = [1] if wall else [0, 1]
        for axis in faces:
            span = box['half'][1-axis]
            for sign in [-1, 1]:
                normal, along = axes[axis]*sign, axes[1-axis]
                for u in np.linspace(-span*.8, span*.8, max(1, math.ceil(2*span/.1))):
                    face = np.array(box['center'])+normal*box['half'][axis]+along*u
                    start = face+normal*.4
                    if wall and not inside_rooms(start[None], structure['rooms'])[0]:
                        continue
                    for height in [.10, .30, .50, .80]:
                        if height <= box['bottom']+.01 or height >= box['top']-.01:
                            continue
                        rays.append([start[0], height, start[1], -normal[0], 0, -normal[1]])
                        records.append(dict(id=box['id'], group='wall' if wall else 'leg_proxy' if 'leg' in box['id'] or 'base' in box['id'] else 'sofa_proxy',
                                            x=float(face[0]), y=height, z=float(face[1])))
    rays = np.array(rays, np.float32)
    t = scene.cast_rays(o3d.core.Tensor(rays))['t_hit'].numpy()
    for record, distance, ray in zip(records, t, rays):
        record['distance'] = float(distance) if np.isfinite(distance) else None
        record['status'] = 'near_reference' if abs(distance-.4) <= .10 else 'nearer_surface' if distance < .3 else 'late_or_missing'
        record['ray'] = ray.tolist()
    json_write(output/'obstacle_probes.json', records)
    summary = {}
    for group in ['wall', 'leg_proxy', 'sofa_proxy']:
        subset = [r for r in records if r['group'] == group]
        summary[group] = dict(probes=len(subset), **{s: sum(r['status'] == s for r in subset) for s in ['near_reference', 'nearer_surface', 'late_or_missing']})
    return summary, records, rays, t


def route_definitions(boxes, structure):
    routes = []
    for box in boxes:
        if box['id'].endswith('-top'):
            continue
        yaw = box['yaw']+math.pi/2
        normal = np.array([math.cos(yaw), math.sin(yaw)])
        centre = np.array(box['center'])
        for sign in [-1, 1]:
            start, end = centre+normal*sign*(box['half'][1]+.95), centre-normal*sign*(box['half'][1]+.6)
            if not inside_rooms(start[None], structure['rooms'])[0]:
                continue
            routes.append(dict(id='approach-'+box['id']+('-a' if sign > 0 else '-b'), kind='obstacle_approach', reference=box['id'],
                               expected='annotation predicts blocker; its exact geometry is unverified', start=start.tolist(), end=end.tolist()))
    for index, door in enumerate(h for h in structure['holes'] if h['type'] == 'DOOR'):
        p = np.array(door['profile'])
        edge = (p[1]-p[0])[[0, 1]]*[1, -1]
        edge /= np.linalg.norm(edge)
        normal = np.array([-edge[1], edge[0]])
        centre = p.mean(0)[[0, 1]]*[1, -1]
        for offset in [-.15, 0, .15]:
            routes.append(dict(id=f'door-{index}-offset-{offset:+.2f}', kind='door_probe', reference=f'door-{index}',
                               expected='structural opening; actual door may be closed',
                               start=(centre+edge*offset+normal*.9).tolist(), end=(centre+edge*offset-normal*.9).tolist()))
    for index, (start, end) in enumerate([
        ([.8,-.2],[5.0,-.2]), ([5.55,-1],[5.55,4.8]), ([6.0,2.3],[6.0,5.1]),
        ([7.7,2.2],[7.7,4.8]), ([-1.65,.1],[-1.65,5.6]), ([.2,5.3],[6.5,5.3]),
        ([5.733851,3.393766],[2.918893,3.393766]), ([6.147518,2.668794],[9.347518,2.668794]),
    ]):
        routes.append(dict(id=f'exploratory-{index}',kind='exploratory',reference=None,
                           expected='not prelabelled free; inspect all contacts',start=start,end=end))
    return routes


def run_routes(collider, definitions, output):
    # Same horizontal dimensions as browser collision. Vertical 5..55cm excludes
    # deliberate foot-ground contact, which is tested separately above.
    half = np.array([.38, .25, .18])
    outcomes = []
    for index, definition in enumerate(definitions):
        a, b = np.array(definition['start']), np.array(definition['end'])
        length = np.linalg.norm(b-a)
        yaw = math.atan2(b[1]-a[1], b[0]-a[0])
        start, end = np.array([a[0], .30, a[1]]), np.array([b[0], .30, b[1]])
        initial = collider.overlap(start, half, yaw)
        result = {**definition, 'yaw': yaw, 'length': float(length), 'initial_intersection': bool(len(initial))}
        if len(initial):
            result.update(status='initial_overlap', contact_fraction=0., contact_point=collider.contact_position(initial[0],start,half,yaw))
        else:
            sweep = collider.translate(start, end, half, yaw)
            if not len(sweep):
                result.update(status='clear', contact_fraction=None, contact_point=None)
            else:
                lo, hi = 0., 1.
                while (hi-lo)*length > .002:
                    mid = (lo+hi)/2
                    if len(collider.translate(start, start+(end-start)*mid, half, yaw)):
                        hi = mid
                    else:
                        lo = mid
                contact = collider.translate(start, start+(end-start)*hi, half, yaw)
                mid_centre=start+(end-start)*hi/2
                swept_half=half+[length*hi/2,0,0]
                result.update(status='blocked',contact_fraction=hi,contact_point=collider.contact_position(contact[0],mid_centre,swept_half,yaw))
        outcomes.append(result)
        if index % 20 == 0:
            print(f'Checked routes {index+1}/{len(definitions)}', flush=True)
    # Stress-test fixed-heading translation with different travel per frame.
    # Every frame uses its complete swept volume; report first-contact tolerance.
    speed_tests = []
    chosen = [r for r in outcomes if r['status'] == 'blocked'][:6]+[r for r in outcomes if r['status'] == 'clear'][:3]
    for route in chosen:
        a, b = route['start'], route['end']
        start, end = np.array([a[0],.3,a[1]]), np.array([b[0],.3,b[1]])
        length = route['length']
        for speed in [.2,.5,1.]:
            for hz in [10,30]:
                count = max(1, math.ceil(length/(speed/hz)))
                hit_distance = None
                for step in range(count):
                    left, right = step/count, (step+1)/count
                    if len(collider.translate(start+(end-start)*left, start+(end-start)*right, half, route['yaw'])):
                        hit_distance = right*length
                        break
                expected = route['status'] == 'blocked'
                speed_tests.append(dict(route=route['id'],speed=speed,hz=hz,blocked=hit_distance is not None,
                                        agrees_with_whole_sweep=(hit_distance is not None)==expected,
                                        first_detected_distance=hit_distance,maximum_step_distance=length/count))
    # Turning: midpoint OBB plus angular displacement bound, <=1cm motion of corners.
    turns = []
    turn_points = [r['start'] for r in outcomes if not r['initial_intersection']][:12]
    for index, xz in enumerate(turn_points):
        centre = [xz[0], .3, xz[1]]
        step = math.radians(1)
        radius = np.linalg.norm(half[[0,2]])
        blocked_angle = None
        initial = bool(len(collider.overlap(centre, half, 0)))
        if not initial:
            for j in range(180):
                margin = radius*step/2
                if len(collider.overlap(centre, half+[margin,0,margin], (j+.5)*step)):
                    blocked_angle = float((j+1)*180/math.pi*step)
                    break
        turns.append(dict(id=f'turn-{index}',position=xz,initial_overlap=initial,
                          first_blocked_angle_degrees=blocked_angle,
                          status='initial_overlap' if initial else 'blocked' if blocked_angle is not None else 'clear_180deg'))
    json_write(output/'routes.json', outcomes)
    return outcomes, speed_tests, turns


def draw_map(output, structure, catalog, points, status, probes, routes):
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    from matplotlib.patches import Rectangle
    with plt.rc_context({'font.size':10,'axes.spines.top':False,'axes.spines.right':False}):
        fig, axes = plt.subplots(1, 3, figsize=(18,7), layout='constrained')
        for ax in axes:
            for room in structure['rooms']:
                p = np.array(room['profile'])*[1,-1]
                p = np.vstack([p,p[0]])
                ax.plot(*p.T, color='#333333', lw=1)
            for obj in catalog:
                lo, hi = obj['bbox_min'], obj['bbox_max']
                if lo[2] < .55 and hi[2] > .06:
                    ax.add_patch(Rectangle((lo[0],-hi[1]),hi[0]-lo[0],hi[1]-lo[1],facecolor='#eeeeee',edgecolor='#bbbbbb',lw=.4,zorder=0))
            ax.set(xlim=(-3,10.5),ylim=(-3,8),aspect='equal',xlabel='Viewer X (scene units; assumed m)',ylabel='Viewer Z (scene units; assumed m)')
        styles = {'supported':('#0072B2','.'),'rough_patch':('#CC79A7','s'),'height_or_gap':('#D55E00','x'),'missing_surface':('#000000','+')}
        for name,(color,marker) in styles.items():
            p = points[status == name]
            axes[0].scatter(*p.T,s=5 if name=='supported' else 13,c=color,marker=marker,label=f'{name}: {len(p)}',linewidths=.6)
        axes[0].set_title('A  Nominal exposed-floor support\nFurniture bounds excluded, not verified free space')
        axes[0].legend(loc='upper center',bbox_to_anchor=(.5,-.13),fontsize=9,ncol=2)
        for name,color,marker in [('near_reference','#0072B2','.'),('nearer_surface','#E69F00','s'),('late_or_missing','#D55E00','x')]:
            rows=[r for r in probes if r['group']=='wall' and r['status']==name]
            if rows:axes[1].scatter([r['x'] for r in rows],[r['z'] for r in rows],s=15,c=color,marker=marker,label=f'{name}: {len(rows)}',linewidths=.6)
        axes[1].set_title('B  Wall-ray annotation comparison\nDisagreement is not automatically a mesh defect')
        axes[1].legend(loc='upper center',bbox_to_anchor=(.5,-.13),fontsize=9)
        for route in routes:
            a,b=np.array(route['start']),np.array(route['end'])
            color='#0072B2' if route['status']=='clear' else '#D55E00' if route['status']=='blocked' else '#777777'
            axes[2].plot([a[0],b[0]],[a[1],b[1]],color=color,alpha=.35,lw=.8,ls='--' if route['status']=='initial_overlap' else '-')
            if route['contact_point'] is not None:
                p=route['contact_point'];axes[2].plot(p[0],p[2],'x',color=color,ms=4)
        for name,color,style in [('clear','#0072B2','-'),('blocked','#D55E00','-'),('initial_overlap','#777777','--')]:
            axes[2].plot([],[],color=color,ls=style,label=f'{name}: {sum(r["status"]==name for r in routes)}')
        axes[2].set_title('C  Full-volume straight sweeps\n0.76 x 0.36 m; obstacle band 0.05 to 0.55 m')
        axes[2].legend(loc='upper center',bbox_to_anchor=(.5,-.13),fontsize=9)
        fig.suptitle('Office GS mesh collision audit | initial geometry gate, no physics certification',fontsize=16)
        fig.savefig(output/'collision_audit.png',dpi=150,facecolor='white')
        fig.savefig(output/'collision_audit.svg',facecolor='white')
        plt.close(fig)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--mesh-dir',type=Path,default=Path('tmp/gs-mesh-validation/office_01'))
    parser.add_argument('--scene-dir',type=Path,default=Path('D:/interiorgs_data/office_01'))
    args=parser.parse_args()
    root=args.mesh_dir.resolve(); output=root/'collision-audit';output.mkdir(exist_ok=True)
    tests=self_test();print(tests,flush=True)
    structure=json.loads((args.scene_dir/'structure.json').read_text())
    catalog=json.loads((args.scene_dir/'semantic_bridge_all/objects_material_catalog.json').read_text())
    boxes=json.loads(Path('src/services/robot-collision/officeCollision.json').read_text(encoding='utf-8'))
    mesh=o3d.io.read_triangle_mesh(str(root/'room_mesh.ply'))
    scene=o3d.t.geometry.RaycastingScene();scene.add_triangles(o3d.t.geometry.TriangleMesh.from_legacy(mesh))
    started=time.perf_counter()
    ground,points,status=ground_audit(scene,structure,catalog,output);print('GROUND',ground,flush=True)
    obstacles,probes,rays,t=obstacle_audit(scene,boxes,structure,output);print('OBSTACLES',obstacles,flush=True)
    raw=o3d.io.read_triangle_mesh(str(root/'room_mesh_raw.ply'))
    raw_scene=o3d.t.geometry.RaycastingScene();raw_scene.add_triangles(o3d.t.geometry.TriangleMesh.from_legacy(raw))
    raw_t=raw_scene.cast_rays(o3d.core.Tensor(rays))['t_hit'].numpy()
    finite=np.isfinite(t)&np.isfinite(raw_t)
    changed=(np.isfinite(t)!=np.isfinite(raw_t)) | (finite & (np.abs(np.where(finite,t,0)-np.where(finite,raw_t,0))>.03))
    cleaning=dict(probes=len(rays),changed_over_3cm=int(changed.sum()),
                  cleaned_late_raw_near=sum(r['status']=='late_or_missing' and abs(float(rt)-.4)<=.1 for r,rt in zip(probes,raw_t)))
    json_write(output/'cleaning_changed_probes.json', [{**record,'raw_distance':float(rt) if np.isfinite(rt) else None}
                 for record,rt,change in zip(probes,raw_t,changed) if change])
    offsets=np.array([(dx,dz) for dx in [-.02,0,.02] for dz in [-.02,0,.02]])
    sampled=points[:,None]+offsets
    ground_origins=np.stack([sampled[...,0],np.full(sampled.shape[:-1],.25),sampled[...,1]],axis=-1)
    ground_rays=np.concatenate([ground_origins,np.broadcast_to([0,-1,0],ground_origins.shape)],axis=-1).astype(np.float32)
    raw_ground_t=raw_scene.cast_rays(o3d.core.Tensor(ground_rays.reshape(-1,6)))['t_hit'].numpy().reshape(-1,9)
    cleaned_ground=np.load(output/'ground_raw.npz')['ray_t']
    cleaning['ground_centres_missing_clean_but_present_raw']=int((~np.isfinite(cleaned_ground[:,4]) & np.isfinite(raw_ground_t[:,4])).sum())
    cleaning['ground_patches_missing_clean_but_complete_raw']=int((~np.isfinite(cleaned_ground).all(1) & np.isfinite(raw_ground_t).all(1)).sum())
    np.savez_compressed(output/'ground_before_cleanup.npz',points=points,ray_t=raw_ground_t)
    del raw_scene,raw
    collider=MeshCollider(mesh)
    routes,speeds,turns=run_routes(collider,route_definitions(boxes,structure),output)
    timings=np.array(collider.timings)
    report=dict(mesh=str(root/'room_mesh.ply'),mesh_sha256=hashlib.sha256((root/'room_mesh.ply').read_bytes()).hexdigest(),
                implementation_tests=tests,units='scene units assumed metres; scale=1; nominal floor=0',
                robot=dict(length=.76,width=.36,obstacle_height_band=[.05,.55],additional_margin=0),
                ground=ground,obstacles=obstacles,cleaning=cleaning,
                routes_summary={s:sum(r['status']==s for r in routes) for s in ['clear','blocked','initial_overlap']},
                routes=routes,speed_tests=speeds,turns=turns,
                collision_query_ms=dict(count=len(timings),median=float(np.median(timings)),p95=float(np.percentile(timings,95)),maximum=float(timings.max())),
                seconds=time.perf_counter()-started,
                limitations=['Open surfaces: surface crossing queried, not solid inside/outside classification.',
                             'Existing annotation boxes and object AABBs are incomplete approximations, not independent geometry truth.',
                             'Ground probe and rigid envelope tests do not certify foot contact, articulated motion or dynamics.',
                             'Turning uses a conservative 1-degree midpoint bound; may stop slightly early.',
                             'Timings measure this offline CPU implementation, not browser or controller integration.'])
    json_write(output/'report.json',report)
    draw_map(output,structure,catalog,points,status,probes,routes)
    print('ROUTES',report['routes_summary'],'TIMING',report['collision_query_ms'],flush=True)
    print('Saved',output,flush=True)


if __name__=='__main__':main()
