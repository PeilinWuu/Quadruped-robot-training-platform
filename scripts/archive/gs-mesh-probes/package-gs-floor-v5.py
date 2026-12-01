# -*- coding: utf-8 -*-
"""Package incremental floor repair, measured regressions, and rejected hybrid."""
import json,runpy,shutil
from pathlib import Path
import numpy as np
import open3d as o3d
from PIL import Image,ImageDraw
ROOT=Path('tmp/gs-mesh-validation/office_01-v5');OUT=Path('data/gs-mesh/office_01-v5');OUT.mkdir(parents=True,exist_ok=True)
F=runpy.run_path('scripts/fuse-gs-mesh-depth.py')
def read(p):return json.loads(p.read_text(encoding='utf-8'))
def write(p,x):p.write_text(json.dumps(x,indent=2,ensure_ascii=False,allow_nan=False),encoding='utf-8')
paths={'V3':Path('tmp/gs-mesh-validation/office_01-v3/final-dense'),'V4':Path('tmp/gs-mesh-validation/office_01-v4/gaustudio-median'),'V5':ROOT/'supported-floor','hybrid-rejected':ROOT/'hybrid'}
data={}
for name,path in paths.items():
    report=read(path/'report.json');audit=read(path/'collision-audit/report.json');fresh=read(path/'fresh-validation/report.json')
    total=sum(v['reference_pixels'] for v in fresh)
    data[name]=dict(ground=audit['ground'],obstacles=audit['obstacles'],routes=audit['routes_summary'],
        coverage=sum(v['covered_pixels'] for v in fresh)/total,
        agreement10cm=sum(v['covered_pixels']*v['fraction_within_10cm'] for v in fresh)/total,triangles=report['mesh']['triangles'])
old=np.load(paths['V4']/'collision-audit/ground_raw.npz');new=np.load(paths['V5']/'collision-audit/ground_raw.npz')
assert np.array_equal(old['points'],new['points']);before=old['status']=='supported';after=new['status']=='supported'
changes=dict(gained=int((~before&after).sum()),lost=int((before&~after).sum()))
# Exact preservation of all triangles whose extent reaches 4cm or above.
a=o3d.io.read_triangle_mesh(str(paths['V4']/'room_mesh.ply'));b=o3d.io.read_triangle_mesh(str(paths['V5']/'room_mesh.ply'))
av=np.asarray(a.vertices);af=np.asarray(a.triangles);bv=np.asarray(b.vertices);bf=np.asarray(b.triangles)
mask=(av[af,1]>=.04).any(1);assert np.array_equal(af,bf[:len(af)]) and np.array_equal(av[af[mask]],bv[bf[:len(af)][mask]])
old_a=read(paths['V4']/'collision-audit/report.json');new_a=read(paths['V5']/'collision-audit/report.json')
assert old_a['obstacles']==new_a['obstacles']
assert all(x['status']==y['status'] and x['contact_fraction']==y['contact_fraction'] for x,y in zip(old_a['routes'],new_a['routes']))
# Independent method, same underlying GS: check plane against stereo near-floor
# points in the pre-existing local floor captures. This is consistency, not truth.
plane=np.array(read(paths['V5']/'report.json')['floor_repair']['plane']);stereo=Path('tmp/gs-mesh-validation/office_01-v4/stereo-dlnr')
checks=[]
for frame in read(stereo/'manifest.json')['frames']:
    if not frame['id'].startswith('floor_'):continue
    d=F['read_depth'](stereo,frame);k,c=F['calibration'](frame);yy,xx=np.mgrid[:d.shape[0],:d.shape[1]]
    xyz=np.stack([(xx-k[0,2])/k[0,0]*d,(yy-k[1,2])/k[1,1]*d,d],-1)@c[:3,:3].T+c[:3,3]
    valid=(d>.3)&(np.abs(xyz[...,1])<.07);residual=np.abs(xyz[valid]@plane[:3]+plane[3])
    checks.append(dict(id=frame['id'],near_floor_points=int(valid.sum()),median_residual=float(np.median(residual)),p95_residual=float(np.percentile(residual,95))))
dest=OUT/'floor';dest.mkdir(exist_ok=True)
for filename in ['room_mesh.ply','room_mesh.glb','report.json','floor-evidence.npz']:shutil.copyfile(paths['V5']/filename,dest/filename)
for dirname in ['collision-audit','fresh-validation']:shutil.copytree(paths['V5']/dirname,dest/dirname,dirs_exist_ok=True)
audit=read(dest/'collision-audit/report.json');audit['mesh']=str((dest/'room_mesh.ply').resolve());write(dest/'collision-audit/report.json',audit)
verify=runpy.run_path('scripts/package-gs-mesh-v3.py')['verify'](dest)
summary=dict(variants=data,changes_vs_v4=changes,stereo_plane_checks=checks,asset_checks=verify,
    preserved_obstacle_triangles=int(mask.sum()),obstacle_and_route_results_identical=True,
    repair=read(paths['V5']/'report.json')['floor_repair'],limitations=['Dominant horizontal-floor assumption; same-GS evidence only.','No improvement claimed for thin obstacles or floating fragments above 4cm.','Hybrid rejected due to new boundary gaps.','Added patches do not certify watertightness.'])
write(OUT/'comparison.json',summary)
oldimg=Image.open(paths['V4']/'floor_central-comparison.png');newimg=Image.open(paths['V5']/'floor_central-comparison.png');w=oldimg.width//3;h=oldimg.height-32
panel=Image.new('RGB',(w*3,h+38),'#14202c');draw=ImageDraw.Draw(panel)
for i,(label,img,box) in enumerate([('GS RGB reference',oldimg,(0,32,w,h+32)),('V4 mesh normals',oldimg,(w*2,32,w*3,h+32)),('V5 supported-floor normals',newimg,(w*2,32,w*3,h+32))]):
    panel.paste(img.crop(box),(i*w,38));draw.text((i*w+10,12),label,fill='white')
panel.save(OUT/'floor-comparison.png')
rows=''.join(f'<tr><td>{name}</td><td>{v["ground"]["supported_fraction"]:.2%}</td><td>{v["ground"]["counts"]["missing_surface"]}</td><td>{v["coverage"]:.2%}</td><td>{v["agreement10cm"]:.2%}</td></tr>' for name,v in data.items())
note=f'''从 223 个不同相机位置的中值深度中推断近水平地面。至少三位置支持、局部高度一致的格子才允许修正；不预设所有缺面都是地面。改动 75,528 个顶点，最大位移 2.50 cm，增加 18 个 6 cm 网格补片。所有达到 4 cm 高度的原三角形坐标完全不变，因此 5–55 cm 障碍带的 64 路线分类及接触位置与 V4 相同；42 组速度/步长检查通过。相对 V4 新增通过 {changes['gained']} 个地面位置，退步 {changes['lost']} 个。这是增量改善，未解决薄障碍、浮片和所有地面高度异常。双目近地面点用于事后交叉核对，不直接写入网格，也不是真实传感器证据。组合 V3 障碍与新地面的候选因交界缺面增加而弃用。'''
(OUT/'README.md').write_text('# V5：有观测支持的地面修正\n\n'+note+'\n\n主候选：floor/room_mesh.ply、floor/room_mesh.glb；所有来源和指标见 comparison.json。原 V3、V4 保留。\n\n复现：repair-gs-supported-floor.py → test-gs-mesh-collision.py → evaluate-gs-mesh-fresh.py → package-gs-floor-v5.py；combine-gs-floor-obstacles.py 记录未采用的组合实验。\n',encoding='utf-8')
(OUT/'index.html').write_text(f'''<!doctype html><meta charset="utf-8"><title>V5 地面改进</title><style>body{{max-width:1300px;margin:30px auto;padding:0 24px;background:#14202c;color:#e1ecf7;font:16px/1.7 system-ui}}a{{color:#8fd3ff}}table{{width:100%;border-collapse:collapse}}td,th{{padding:10px;text-align:left;border-bottom:1px solid #51667b}}img{{max-width:100%}}</style><h1>V5：有观测支持的地面修正</h1><p>{note}</p><p><a href="/tools/gs-mesh/collision-review.html?version=v5-floor">打开候选回放</a> · <a href="floor/room_mesh.ply">PLY</a> · <a href="floor/room_mesh.glb">GLB</a> · <a href="comparison.json">完整数据</a></p><table><tr><th>版本</th><th>地面支撑</th><th>缺面</th><th>保留视角覆盖</th><th>10 cm 内一致率</th></tr>{rows}</table><p>固定探针是开发集；深度来自相同 GS，指标不代表实机精度。hybrid-rejected 是未采用的组合实验。</p><img src="floor-comparison.png" alt="原GS、V4与V5相同相机下的法线图"><p>补片与相邻三角形可能重叠，未保证水密；适用于当前静态场景研究候选，未验证足端接触动力学。</p>''',encoding='utf-8')
print(json.dumps(dict(changes=changes,stereo_checks=checks,verify=verify),indent=2),flush=True)
