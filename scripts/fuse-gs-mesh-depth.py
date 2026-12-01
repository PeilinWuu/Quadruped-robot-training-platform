"""Fuse application-rendered GS depth; export a mesh and same-model validation.

Usage: python scripts/fuse-gs-mesh-depth.py tmp/gs-mesh-validation/office_01
Requires Open3D 0.19, NumPy and Pillow. No learned geometry or proxy boxes used.
"""
import argparse
import json
import shutil
import struct
import time
from pathlib import Path

import numpy as np
import open3d as o3d
from PIL import Image, ImageDraw


def calibration(frame):
    w, h = frame['width'], frame['height']
    p = np.array(frame['projection']).reshape(4, 4, order='F')
    # Integer pixel index corresponds to pixel centre (index + 0.5) in NDC.
    k = np.array([[p[0, 0]*w/2, 0, (1-p[0, 2])*w/2-.5],
                  [0, p[1, 1]*h/2, (1+p[1, 2])*h/2-.5], [0, 0, 1]])
    camera_world = np.array(frame['cameraWorld']).reshape(4, 4, order='F')
    return k, camera_world @ np.diag([1, -1, -1, 1])


def read_depth(root, frame):
    d = np.fromfile(root/frame['file'], dtype='<f4')
    if d.size != frame['width']*frame['height']:
        raise ValueError('Depth length mismatch: '+frame['file'])
    return d.reshape(frame['height'], frame['width'])


def filter_depth(d, maximum):
    valid = np.isfinite(d) & (d >= .15) & (d <= maximum)
    edge = np.zeros(d.shape, dtype=bool)
    # Reject both sides of abrupt jumps without wrap-around or filling holes.
    for a, b in [(np.s_[:-1, :], np.s_[1:, :]), (np.s_[:, :-1], np.s_[:, 1:])]:
        jump = valid[a] & valid[b] & (np.abs(d[a]-d[b]) > .10+.03*np.minimum(d[a], d[b]))
        edge[a] |= jump
        edge[b] |= jump
    return np.where(valid & ~edge, d, 0).astype(np.float32)


def mesh_stats(mesh):
    v, f = np.asarray(mesh.vertices), np.asarray(mesh.triangles)
    if not len(v) or not len(f) or not np.isfinite(v).all():
        raise ValueError('Empty or invalid triangle mesh')
    _, sizes, _ = mesh.cluster_connected_triangles()
    edges = np.sort(np.concatenate([f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]]), axis=1)
    _, count = np.unique(edges, axis=0, return_counts=True)
    return dict(vertices=len(v), triangles=len(f), bounds=[v.min(0).tolist(), v.max(0).tolist()],
                connected_components=len(sizes), largest_component_triangles=int(max(sizes)),
                boundary_edges=int((count == 1).sum()), nonmanifold_edges=int((count > 2).sum()),
                surface_area=float(mesh.get_surface_area()))


def write_glb(path, mesh):
    """Minimal glTF 2.0 binary mesh, using the same Y-up geometry as the PLY."""
    arrays = [np.asarray(mesh.vertices).astype('<f4'), np.asarray(mesh.vertex_normals).astype('<f4'),
              np.asarray(mesh.triangles).astype('<u4').reshape(-1)]
    buffers, views, accessors, offset = [], [], [], 0
    for index, array in enumerate(arrays):
        data = array.tobytes()
        views.append(dict(buffer=0, byteOffset=offset, byteLength=len(data), target=34963 if index == 2 else 34962))
        accessor = dict(bufferView=index, componentType=5125 if index == 2 else 5126,
                        count=len(array), type='SCALAR' if index == 2 else 'VEC3')
        if index == 0:
            accessor.update(min=array.min(0).tolist(), max=array.max(0).tolist())
        accessors.append(accessor)
        buffers.append(data)
        offset += len(data)
    document = dict(asset=dict(version='2.0', generator='GS depth TSDF experiment'),
                    scene=0, scenes=[dict(nodes=[0])], nodes=[dict(mesh=0)],
                    meshes=[dict(primitives=[dict(attributes=dict(POSITION=0, NORMAL=1), indices=2, material=0)])],
                    materials=[dict(doubleSided=True, pbrMetallicRoughness=dict(baseColorFactor=[.65,.73,.8,1],metallicFactor=0,roughnessFactor=.85))],
                    buffers=[dict(byteLength=offset)], bufferViews=views, accessors=accessors)
    header = json.dumps(document, separators=(',', ':')).encode('utf-8')
    header += b' ' * (-len(header) % 4)
    binary = b''.join(buffers)
    binary += b'\0' * (-len(binary) % 4)
    path.write_bytes(struct.pack('<III', 0x46546c67, 2, 28+len(header)+len(binary))
                     + struct.pack('<II', len(header), 0x4e4f534a)+header
                     + struct.pack('<II', len(binary), 0x004e4942)+binary)


def validate(root, frames, mesh, depth_max=12):
    scene = o3d.t.geometry.RaycastingScene()
    scene.add_triangles(o3d.t.geometry.TriangleMesh.from_legacy(mesh))
    results, panels = [], []
    for frame in frames:
        if frame['split'] != 'validation':
            continue
        k, c2w = calibration(frame)
        w, h = frame['width'], frame['height']
        yy, xx = np.mgrid[:h, :w]
        directions = np.stack([(xx-k[0, 2])/k[0, 0], (yy-k[1, 2])/k[1, 1], np.ones((h, w))], axis=-1) @ c2w[:3, :3].T
        origins = np.broadcast_to(c2w[:3, 3], directions.shape)
        rays = np.concatenate([origins, directions], axis=-1).astype(np.float32)
        cast = scene.cast_rays(o3d.core.Tensor(rays))
        rendered = cast['t_hit'].numpy()
        reference = read_depth(root, frame)
        valid_ref = np.isfinite(reference) & (reference >= .15) & (reference <= depth_max)
        hit = np.isfinite(rendered)
        valid = valid_ref & hit
        difference = np.abs(rendered[valid]-reference[valid])
        results.append(dict(name=frame['name'], reference_pixels=int(valid_ref.sum()),
                            covered_pixels=int(valid.sum()), coverage=float(valid.sum()/max(1, valid_ref.sum())),
                            median_abs_depth_error=float(np.median(difference)) if len(difference) else None,
                            p95_abs_depth_error=float(np.percentile(difference, 95)) if len(difference) else None,
                            fraction_within_10cm=float(np.mean(difference <= .1)) if len(difference) else None))
        normals = cast['primitive_normals'].numpy()
        normal_rgb = np.clip((normals+1)*127.5, 0, 255).astype(np.uint8)
        normal_rgb[~hit] = [20, 24, 32]
        normal_image = Image.fromarray(normal_rgb)
        normal_image.save(root/(frame['name']+'-mesh-normals.png'))
        depth_rgb = np.repeat(np.clip(255*(1-np.minimum(reference/12, 1)), 0, 255).astype(np.uint8)[..., None], 3, axis=2)
        depth_rgb[~valid_ref] = 0
        panel = Image.new('RGB', (w*3, h+32), '#141820')
        panel.paste(Image.open(root/'rgb'/(frame['id']+'.png')).convert('RGB'), (0, 32))
        panel.paste(Image.fromarray(depth_rgb), (w, 32))
        panel.paste(normal_image, (w*2, 32))
        draw = ImageDraw.Draw(panel)
        for column, title in enumerate(['GS RGB', 'GS input depth', 'Extracted mesh normals']):
            draw.text((column*w+10, 10), frame['name']+' | '+title, fill='white')
        panel.save(root/(frame['name']+'-comparison.png'))
        panels.append(panel)
    if panels:
        image = Image.new('RGB', (panels[0].width, sum(p.height for p in panels)))
        y = 0
        for panel in panels:
            image.paste(panel, (0, y))
            y += panel.height
        image.save(root/'comparison.png')
    return results


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('input', type=Path)
    parser.add_argument('--voxel', type=float, default=.03)
    parser.add_argument('--depth-max', type=float, default=12)
    parser.add_argument('--output', type=Path, help='Separate experiment output; inputs are preserved')
    parser.add_argument('--additional-input', type=Path, action='append', default=[])
    parser.add_argument('--sdf-trunc', type=float, help='TSDF truncation in scene units; default four voxels')
    parser.add_argument('--min-component-faces', type=int, default=50)
    args = parser.parse_args()
    if args.voxel <= 0 or args.depth_max <= .15:
        parser.error('voxel and depth range must be positive')
    source = args.input.resolve()
    root = args.output.resolve() if args.output else source
    if args.additional_input and root == source:
        parser.error('Additional inputs require a separate --output')
    trunc = args.sdf_trunc if args.sdf_trunc is not None else args.voxel*4
    if trunc < args.voxel or args.min_component_faces < 0:
        parser.error('Truncation must be at least one voxel; component threshold cannot be negative')
    root.mkdir(parents=True, exist_ok=True)
    manifest = json.loads((source/'manifest.json').read_text(encoding='utf-8'))
    if root != source:
        frames = []
        (root/'rgb').mkdir(exist_ok=True)
        for index, directory in enumerate([source]+[p.resolve() for p in args.additional_input]):
            data = json.loads((directory/'manifest.json').read_text(encoding='utf-8'))
            for field in ['assetSha256','depthDefinition','alphaClip','cameraConvention']:
                if data[field] != manifest[field]:
                    raise ValueError('Incompatible depth input: '+field)
            for original in data['frames']:
                frame = dict(original, id=f'{index}_{original["id"]}', file=str((directory/original['file']).resolve()))
                if frame['split'] == 'validation':
                    shutil.copyfile(directory/'rgb'/(original['id']+'.png'), root/'rgb'/(frame['id']+'.png'))
                frames.append(frame)
        manifest['frames'] = frames
        (root/'manifest.json').write_text(json.dumps(manifest, indent=2), encoding='utf-8')
    start = time.perf_counter()
    volume = o3d.pipelines.integration.ScalableTSDFVolume(
        voxel_length=args.voxel, sdf_trunc=trunc,
        color_type=o3d.pipelines.integration.TSDFVolumeColorType.NoColor)
    counts, skipped = [], []
    for frame in manifest['frames']:
        if frame['split'] != 'fusion':
            continue
        d = read_depth(root, frame)
        h, w = d.shape
        centre = d[h//3:2*h//3, w//3:2*w//3]
        centre = centre[np.isfinite(centre) & (centre > 0)]
        if len(centre) and np.median(centre) < .3:
            skipped.append(frame['id'])
            continue
        depth = filter_depth(d, args.depth_max)
        if np.count_nonzero(depth) < 1000:
            skipped.append(frame['id'])
            continue
        k, c2w = calibration(frame)
        intrinsic = o3d.camera.PinholeCameraIntrinsic(w, h, k[0, 0], k[1, 1], k[0, 2], k[1, 2])
        rgbd = o3d.geometry.RGBDImage.create_from_color_and_depth(
            o3d.geometry.Image(np.zeros((h, w, 3), dtype=np.uint8)), o3d.geometry.Image(depth),
            depth_scale=1., depth_trunc=args.depth_max, convert_rgb_to_intensity=False)
        volume.integrate(rgbd, intrinsic, np.linalg.inv(c2w))
        counts.append(int(np.count_nonzero(depth)))
        if len(counts) % 32 == 0:
            print(f'Integrated {len(counts)} views', flush=True)
    mesh = volume.extract_triangle_mesh()
    raw_stats = mesh_stats(mesh)
    if not o3d.io.write_triangle_mesh(str(root/'room_mesh_raw.ply'), mesh):
        raise IOError('Failed to save raw mesh')
    labels, sizes, _ = mesh.cluster_connected_triangles()
    mesh.remove_triangles_by_mask(np.asarray(sizes)[np.asarray(labels)] < args.min_component_faces)
    mesh.remove_degenerate_triangles().remove_duplicated_triangles().remove_unreferenced_vertices()
    mesh.compute_vertex_normals()
    final_stats = mesh_stats(mesh)
    path = root/'room_mesh.ply'
    if not o3d.io.write_triangle_mesh(str(path), mesh):
        raise IOError('Failed to save final mesh')
    reloaded = o3d.io.read_triangle_mesh(str(path))
    assert len(reloaded.triangles) == final_stats['triangles']
    # GLB is a convenient secondary preview asset; PLY remains authoritative.
    write_glb(root/'room_mesh.glb', mesh)
    report = dict(asset=manifest['asset'], assetSha256=manifest['assetSha256'],
                  method=manifest['depthDefinition']+' -> Open3D TSDF -> Marching Cubes',
                  open3d=o3d.__version__, voxel=args.voxel, sdf_trunc=trunc,
                  min_component_faces=args.min_component_faces,
                  depth_max=args.depth_max, alpha_clip=manifest['alphaClip'],
                  integrated_views=len(counts), skipped_views=skipped, integrated_depth_samples=sum(counts),
                  raw=raw_stats, mesh=final_stats,
                  validation=validate(root, manifest['frames'], mesh, args.depth_max),
                  limitation='Held-out camera reprojection measures consistency with the same GS model, not physical accuracy. Non-watertight mesh; tiny-component removal can remove real small obstacles. Not certified for collision/navigation.',
                  seconds=time.perf_counter()-start)
    (root/'report.json').write_text(json.dumps(report, indent=2), encoding='utf-8')
    print(json.dumps(report, indent=2), flush=True)


if __name__ == '__main__':
    main()
