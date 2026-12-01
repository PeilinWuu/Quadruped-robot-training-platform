"""Pixel-retention probe inspired by DN-Splatter isooctree_dn.py.

This measures mask retention, not reconstruction or collision accuracy.
Upstream audited commit: 97588b4290128ce7ba6fdbfaac3020b42b17de4c.
"""
import json
import runpy
from pathlib import Path
import numpy as np

root=Path('tmp/gs-mesh-validation/office_01')
frames=json.loads((root/'manifest.json').read_text())['frames']
current_filter=runpy.run_path('scripts/fuse-gs-mesh-depth.py')['filter_depth']
rows=[]
for frame in frames:
    if frame['split']!='fusion':
        continue
    depth=np.fromfile(root/frame['file'],dtype='<f4').reshape(frame['height'],frame['width'])
    valid=np.isfinite(depth)&(depth>=.15)&(depth<=12)
    row={'id':frame['id'],'valid_input':int(valid.sum()),'current_kept':int(np.count_nonzero(current_filter(depth,12)))}
    for ratio in [.005,.02,.05]:
        keep=np.ones(depth.shape,dtype=bool)
        for a,b in [(np.s_[:,:-1],np.s_[:,1:]),(np.s_[:-1,:],np.s_[1:,:])]:
            agrees=np.abs(depth[a]-depth[b])<np.minimum(depth[a],depth[b])*ratio
            keep[a]&=agrees
            keep[b]&=agrees
        row[str(ratio)]=int((keep&valid).sum())
    rows.append(row)
totals={key:sum(row[key] for row in rows) for key in rows[0] if key!='id'}
result={'upstream_commit':'97588b4290128ce7ba6fdbfaac3020b42b17de4c',
        'scope':'pixel-retention comparison only, all 192 fusion candidates, no mesh quality inference',
        'totals':totals,
        'fraction_of_range_valid':{key:value/totals['valid_input'] for key,value in totals.items() if key!='valid_input'},
        'frames':rows}
(root/'dn-splatter-mask-probe.json').write_text(json.dumps(result,indent=2),encoding='utf-8')
print(json.dumps(result['fraction_of_range_valid'],indent=2))
