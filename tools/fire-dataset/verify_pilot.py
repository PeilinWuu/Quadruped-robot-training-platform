"""Audit packaged pairs, source equality, coordinate mapping and initial conditions."""
import json
from pathlib import Path
import numpy as np
from PIL import Image, ImageDraw
from build_pilot import OUT, sha, write
from dataset import FlamePairs, encode, decode

root=OUT/'dataset'
manifest=json.loads((root/'manifest.json').read_text())
meta=json.loads((root/'scene/metadata.json').read_text())
cond=np.load(root/'scene/condition.npz')
support=cond['surface_support']
matrix=np.array(meta['index_to_native_world'])
points=np.array([[0,0,0,1],[127,127,127,1],[31,62,93,1]],float)
world=points@matrix.T
np.testing.assert_allclose(world@np.linalg.inv(matrix).T,points,atol=1e-10)
np.testing.assert_allclose(world[1,:3],meta['source_geometry']['bounding_box']['max'],atol=1e-6)
assert np.all(support[tuple(cond['gaussian_voxels_xyz'].T)]>0)
report={'coordinate_roundtrip':True,'gaussian_mapping_on_support':True,'sequences':[]}
canvas=Image.new('RGB',(4*256,4*290),'#111111');draw=ImageDraw.Draw(canvas)
for row,case in enumerate(manifest['sequences']):
    name=case['sequence'];seq=root/'sequences'/name
    sm=json.loads((seq/'manifest.json').read_text());frames=sm['frames']
    ignition=np.load(seq/'ignition.npy')
    assert ignition.sum()>0 and np.all(ignition[support==0]==0)
    first=np.load(root/frames[0]['path'])
    np.testing.assert_allclose(first['wood'],ignition*1.2,atol=1e-6)
    assert np.all(first['occupancy']==support)
    for record in frames:
        assert sha(root/record['path'])==record['sha256']
    for j,k in enumerate([0,len(frames)//3,2*len(frames)//3,len(frames)-1]):
        f=frames[k]
        with np.load(root/f['path']) as data, np.load(f['source_path']) as source:
            for key in data.files:
                np.testing.assert_array_equal(data[key],source[key])
            # Raw max projection, fixed display range [0,1], not a rendered flame image.
            gray=np.clip(data['fuel'].max(axis=1),0,1)
            arr=np.uint8(gray.T[::-1]*255)
            img=Image.fromarray(arr).convert('RGB').resize((256,256))
            canvas.paste(img,(j*256,row*290+30))
            draw.text((j*256+5,row*290+5),f'{name}  t={f["time_model"]:.2f}',fill='white')
    final=np.load(root/frames[-1]['path'])
    report['sequences'].append(dict(name=name,frames=len(frames),ignition_voxels=int(ignition.sum()),
        final_fuel_max=float(final['fuel'].max()),final_wood_hot=int((final['wood']>=1).sum()),
        all_output_hashes_pass=True,four_source_frames_exact=True))
canvas.save(root/'field_preview.png')
counts={}
for split in ['train','validation_same_scene']:
    ds=FlamePairs(root,split)
    for idx in [0,len(ds)-1]:
        a=ds[idx]
        assert np.isfinite(a['state']).all()
        np.testing.assert_allclose(a['state']+a['delta'],a['target'],atol=1e-6)
        np.testing.assert_allclose(encode(decode(a['state'])),a['state'],atol=1e-6)
    counts[split]=len(ds)
report['pair_counts']=counts
report['dataset_bytes']=sum(p.stat().st_size for p in root.rglob('*') if p.is_file())
report['preview']='XYZ fuel maximum projection along Y; fixed [0,1] grayscale; not volume rendering'
write(root/'validation.json',report)
print(json.dumps(report,indent=2))
