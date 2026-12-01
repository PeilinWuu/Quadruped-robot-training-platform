"""Small, reproducible shading study; reads caches, never cooks the simulation.

export-float runs in Hython. bake/render run in the project's ordinary Python.
The baked field is an angular approximation of incident emission, not temperature.
"""
import argparse
import hashlib
import json
from pathlib import Path
import numpy as np

ROOT = Path('D:/interiorgs_data/houdini-gs/chair116-thermofem-v1')
SELECTED = [24, 48, 72]


def digest(data):
    return hashlib.sha256(data).hexdigest()


def export_float(root):
    import hou
    meta = json.loads((root/'volume/metadata.json').read_text())
    out = root/'radiance-study'
    out.mkdir(exist_ok=True)
    # Keep native voxel arrays and transforms, avoiding a second export resampling.
    for index in SELECTED:
        row = meta['frames'][index]
        source = root/'pyro/cache'/f'fire.{row["sourceFrame"]:04}.bgeo.sc'
        assert digest(source.read_bytes()) == row['sourceSha256']
        geo = hou.Geometry()
        geo.loadFromFile(str(source))
        arrays = {}
        for prim in geo.prims():
            name = prim.attribValue('name')
            if name not in ('density', 'flame', 'fuel_mask'):
                continue
            arrays[name] = np.frombuffer(prim.allVoxelsAsString(), np.float32).reshape(prim.resolution()[::-1])
            origin = np.array(prim.indexToPos((0, 0, 0)))
            arrays[name+'_origin'] = origin
            arrays[name+'_spacing'] = np.array(prim.indexToPos((1, 1, 1)))-origin
        np.savez_compressed(out/f'raw_{index:03}.npz', **arrays)
        print('Native float fields', index, flush=True)


def read_frame(root, meta, index):
    row = meta['frames'][index]
    data = (root/'volume'/row['file']).read_bytes()
    assert digest(data) == row['sha256']
    encoded = np.frombuffer(data, np.uint8).reshape((*meta['dimensions'][::-1], 4)).astype(np.float32)/255
    decoded = encoded.copy()
    decoded[..., :3] = decoded[..., :3]**2*np.array(meta['fieldScales'])
    return encoded, decoded


def emission(fields, meta):
    look = meta['pyroLook']
    ramp = np.array(look['colorRamp'], np.float32)
    u = np.clip((fields[..., 2]-look['colorRange'][0])/np.diff(look['colorRange'])[0], 0, 1)*255
    i = np.floor(u).astype(int)
    rgb = ramp[i]*(1-(u-i)[..., None])+ramp[np.minimum(i+1, 255)]*(u-i)[..., None]
    return (rgb*fields[..., 1, None]*look['intensityScale']*look['displayExposure']).astype(np.float32)


def bake(root):
    from scipy.ndimage import map_coordinates
    meta_bytes = (root/'volume/metadata.json').read_bytes()
    meta = json.loads(meta_bytes)
    out = root/'radiance-study'
    out.mkdir(exist_ok=True)
    dims = np.ceil(np.array(meta['dimensions'])/2).astype(int)
    spacing = (np.array(meta['worldUpper'])-meta['worldLower'])/dims
    # Six axis-aligned discrete ordinates. Each slab is integrated analytically;
    # average incoming intensities approximate isotropic single scattering.
    # Limitations: coarse angular sampling, no solid occlusion or multiple bounce.
    coords = np.array(np.meshgrid(*[(np.arange(dims[i])+.5)*meta['dimensions'][i]/dims[i]-.5 for i in (2, 1, 0)], indexing='ij'))
    manifest = dict(schema='fire-incident-radiance-v1', dimensions=dims.tolist(),
        worldLower=meta['worldLower'], worldUpper=meta['worldUpper'], fps=meta['fps'],
        sourceMetadataSha256=digest(meta_bytes), smokeScale=7., emissionScale=meta['pyroLook']['displayExposure'],
        albedo=.6, encoding='little-endian RGBA float16; linear incident RGB; A unused',
        method='6 equally weighted axis directions; exact constant-slab attenuation; zero boundary illumination',
        limitations='No solid occlusion, no multiple scattering, coarse angular quadrature; artistic optical coefficients, not calibrated radiometry.', frames=[])
    max_light = 0.
    unlit_source_lit_smoke = 0
    for index, row in enumerate(meta['frames']):
        _, fields = read_frame(root, meta, index)
        small = np.stack([map_coordinates(fields[..., c], coords, order=1, mode='nearest') for c in range(3)], axis=-1)
        sigma = small[..., 0]*manifest['smokeScale']
        source = emission(small, meta)
        light = np.zeros_like(source)
        for axis in range(3):
            ds = spacing[2-axis]
            ext = np.moveaxis(sigma, axis, 0)
            src = np.moveaxis(source, axis, 0)
            result = np.moveaxis(light, axis, 0)
            trans_half = np.exp(-ext*ds*.5)
            integ_half = np.where(ext>1e-6, -np.expm1(-ext*ds*.5)/np.maximum(ext, 1e-6), ds*.5)
            for reverse in (False, True):
                incoming = np.zeros_like(src[0])
                indices = range(len(src)-1, -1, -1) if reverse else range(len(src))
                for j in indices:
                    center = incoming*trans_half[j, ..., None]+src[j]*integ_half[j, ..., None]
                    result[j] += center/6.
                    incoming = center*trans_half[j, ..., None]+src[j]*integ_half[j, ..., None]
        assert np.isfinite(light).all() and light.min()>=0
        max_light = max(max_light, float(light.max()))
        unlit_source_lit_smoke += int(((sigma>.01)&(source.max(-1)<1e-5)&(light.max(-1)>.001)).sum())
        rgba = np.zeros((*light.shape[:-1], 4), dtype='<f2')
        rgba[..., :3] = light
        assert np.isfinite(rgba).all()
        data = rgba.tobytes()
        name = f'light_{index:03}.bin'
        (out/name).write_bytes(data)
        manifest['frames'].append(dict(file=name, sha256=digest(data), sourceSha256=row['sha256']))
        if index%24 == 0:
            print('Baked incident light', index, flush=True)
    manifest['verification'] = dict(finite=True, maximumIncidentChannel=max_light,
        nonEmittingSmokeCellsReceivingLight=unlit_source_lit_smoke,
        bytes=sum((out/r['file']).stat().st_size for r in manifest['frames']))
    (out/'metadata.json').write_text(json.dumps(manifest, indent=2), encoding='utf-8')
    print(json.dumps(manifest['verification']), flush=True)


def smooth(a, b, x):
    t = np.clip((x-a)/(b-a), 0, 1)
    return t*t*(3-2*t)


def render(root):
    from scipy.ndimage import map_coordinates
    from PIL import Image, ImageDraw
    meta = json.loads((root/'volume/metadata.json').read_text())
    out = root/'radiance-study'
    light_meta = json.loads((out/'metadata.json').read_text())
    width, height = 480, 360
    # Exactly the preview's backrest camera; the isolated volume is intentional.
    eye = np.array([1.65, .95, 4.5])
    target = np.array([2.37, .64, 3.97])
    forward = target-eye
    forward /= np.linalg.norm(forward)
    right = np.cross(forward, [0, 1, 0]); right /= np.linalg.norm(right)
    up = np.cross(right, forward)
    x, y = np.meshgrid((np.arange(width)+.5)/width*2-1, 1-(np.arange(height)+.5)/height*2)
    rays = forward+np.tan(np.pi/6)*(x[..., None]*right*width/height+y[..., None]*up)
    rays = (rays/np.linalg.norm(rays, axis=-1, keepdims=True)).reshape(-1, 3)
    lower, upper = np.array(meta['worldLower']), np.array(meta['worldUpper'])
    ab = np.stack([(lower-eye)/rays, (upper-eye)/rays])
    start = np.maximum(np.min(ab, axis=0).max(-1), 0)
    end = np.max(ab, axis=0).min(-1)
    visible = end>start
    ray = rays[visible]; start = start[visible]; end = end[visible]
    dims = np.array(meta['dimensions'])
    records = []
    for index in SELECTED:
        encoded, decoded = read_frame(root, meta, index)
        native = np.load(out/f'raw_{index:03}.npz')
        light = np.fromfile(out/f'light_{index:03}.bin', '<f2').astype(np.float32).reshape((*light_meta['dimensions'][::-1], 4))
        panels = []
        # Native float is an additional diagnostic, not claimed to be the web view.
        for profile, steps in [('Previous', 320), ('New 3D preview', 320), ('Native float reference', 640)]:
            ds = (end-start)/steps
            T = np.ones(len(ray), np.float32)
            Le = np.zeros((len(ray), 3), np.float32); Ls = Le.copy()
            for step in range(steps):
                pos = eye+ray*(start+(step+.5)*ds)[:, None]
                uv = (pos-lower)/(upper-lower)
                coords = (uv*dims-.5)[:, ::-1].T
                if profile=='Native float reference':
                    s = np.stack([map_coordinates(native[name], ((pos-native[name+'_origin'])/native[name+'_spacing'])[:, ::-1].T,
                        order=1, mode='constant', cval=0, prefilter=False) for name in ('density', 'flame', 'fuel_mask')], -1)
                    sky = map_coordinates(decoded[..., 3], coords, order=1, mode='nearest')
                else:
                    s = np.stack([map_coordinates((encoded if profile=='Previous' else decoded)[..., c], coords,
                        order=1, mode='nearest', prefilter=False) for c in range(4)], -1)
                    sky = s[:, 3]
                    if profile=='Previous': s[:, :3] = s[:, :3]**2*meta['fieldScales']
                flame = s[:, 1]
                smoke = s[:, 0]*7
                alpha = -np.expm1(-smoke*ds)
                emit = flame*meta['pyroLook']['intensityScale']*meta['pyroLook']['displayExposure']
                ambient = np.array([.055, .063, .075])*(.12+.88*sky[:, None]**(7/5))
                if profile=='Previous':
                    core = smooth(.10, .65, flame)
                    fire = np.array([1, .075, .006])*(1-core[:, None])+np.array([1, .30, .055])*core[:, None]
                    bright = smooth(.65, .85, flame)*.35
                    fire = fire*(1-bright[:, None])+np.array([1, .62, .22])*bright[:, None]
                    emit *= smooth(.004, .06, flame)*(.6+.4*core)
                    e = fire*emit[:, None]
                    ambient = ambient+np.array([1, .24, .035])*(emit/(1+emit))[:, None]*.7
                else:
                    e = emission(s, meta)
                    lc = (uv*np.array(light_meta['dimensions'])-.5)[:, ::-1].T
                    ambient = ambient+.6*np.stack([map_coordinates(light[..., c], lc, order=1, mode='nearest') for c in range(3)], -1)
                active = (T>=.008)&((smoke>=.0002)|(flame>=.0002))
                Le += (T*np.where(smoke>1e-5, alpha/np.maximum(smoke, 1e-5), ds)*active)[:, None]*e
                Ls += (T*alpha*active)[:, None]*ambient
                T *= np.where(active, 1-alpha, 1)
            if profile=='Previous': Le /= 1+(Le@np.array([.2126, .7152, .0722]))[:, None]/1.5
            radiance = .018*T[:, None]+Le+Ls
            mapped = np.clip(radiance*(2.51*radiance+.03)/(radiance*(2.43*radiance+.59)+.14), 0, 1)
            rgb = np.where(mapped<.0031308, 12.92*mapped, 1.055*mapped**(1/2.4)-.055)
            bg = .018*(2.51*.018+.03)/(.018*(2.43*.018+.59)+.14)
            bg = 1.055*bg**(1/2.4)-.055
            pixels = np.full((width*height, 3), bg, np.float32)
            pixels[visible] = rgb
            image = Image.fromarray(np.rint(np.clip(pixels.reshape(height, width, 3), 0, 1)*255).astype(np.uint8))
            panel = Image.new('RGB', (width, height+32), '#12171e'); panel.paste(image, (0, 32))
            ImageDraw.Draw(panel).text((12, 10), profile, fill='white')
            panels.append(panel)
            records.append(dict(frame=index, profile=profile, steps=steps, maximumRadiance=float(radiance.max())))
            print('Rendered', index, profile, flush=True)
        sheet = Image.new('RGB', (width*3, height+32))
        for i, panel in enumerate(panels): sheet.paste(panel, (width*i, 0))
        sheet.save(out/f'comparison_{index:03}.png')
    verification = dict(camera=dict(position=eye.tolist(), target=target.tolist(), fov=60, resolution=[width, height]),
        scope='Isolated volume, neutral background, no GS or solid depth; CPU integrator approximates web profiles. Native float retains original gas grid, but shares coarse lighting and exported sky.',
        encodedMidpoint=.25, decodedMidpoint=.5, records=records)
    # Analytic homogeneous-slab integration is invariant to step subdivision.
    errors = []
    for n in (16, 320, 640):
        tau = 1.; L = 0.; ds = 2/n
        for _ in range(n):
            a = -np.expm1(-.7*ds); L += tau*3*a/.7; tau *= 1-a
        errors.append(abs(L-3/.7*(1-np.exp(-1.4))))
    assert max(errors)<1e-12
    verification['homogeneousSlabMaxError'] = max(errors)
    (out/'verification.json').write_text(json.dumps(verification, indent=2), encoding='utf-8')
    cards = ''.join(f'<h2>{i/12:g} 秒</h2><img src="comparison_{i:03}.png" alt="旧版、新三维预览与原始浮点场的相机一致对照">' for i in SELECTED)
    (out/'index.html').write_text('''<!doctype html><meta charset="utf-8"><title>椅背烟火渲染对照</title>
<style>body{background:#12171e;color:#e7edf5;font:16px system-ui;max-width:1440px;margin:30px auto;padding:16px}img{width:100%}a{color:#80caff}p{line-height:1.7}</style>
<h1>同一份火焰，检查渲染链的损失</h1><p>从左到右：旧版外观、新版三维预览算法、原始浮点气相参考。相同椅背相机与时间。这里特意去掉 GS 与物体遮挡，只观察烟火；不是最终场景截图，也不是 Cycles 渲染。新版组合了线性场插值、原配色、单次显示映射和邻域烟雾受光，因此不能凭这组对照给每项改动单独归因。</p>
<p><a href="/index.html?source=gs-generalization&case=chair116-fem&radiance=1">打开 GS 三维预览：新版 / 旧版切换</a> · <a href="verification.json">数值与边界记录</a></p>'''+cards, encoding='utf-8')


if __name__=='__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['export-float', 'bake', 'render'])
    parser.add_argument('--root', type=Path, default=ROOT)
    args = parser.parse_args()
    {'export-float': export_float, 'bake': bake, 'render': render}[args.action](args.root)
