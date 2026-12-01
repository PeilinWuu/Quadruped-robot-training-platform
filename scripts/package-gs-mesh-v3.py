# -*- coding: utf-8 -*-
"""Publish local full-scene artifacts with provenance, comparisons and caveats."""
import hashlib
import json
import shutil
import struct
from pathlib import Path
import numpy as np
import open3d as o3d
from PIL import Image,ImageDraw
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt

ROOT=Path('tmp/gs-mesh-validation/office_01-v3')
PREVIOUS=Path('tmp/gs-mesh-validation/office_01-v2/coverage-preserve')
OUT=Path('data/gs-mesh/office_01-v3')


def read(path):return json.loads(path.read_text(encoding='utf-8'))
def write(path,value):path.write_text(json.dumps(value,indent=2,ensure_ascii=False,allow_nan=False),encoding='utf-8')


def fresh_stats(results):
    reference=sum(r['reference_pixels'] for r in results)
    return dict(reference_pixels=reference,coverage=sum(r['covered_pixels'] for r in results)/reference,
        within10cm=sum(r['covered_pixels']*r['fraction_within_10cm'] for r in results)/reference)


def verify(directory):
    mesh=o3d.io.read_triangle_mesh(str(directory/'room_mesh.ply'));v=np.asarray(mesh.vertices);f=np.asarray(mesh.triangles)
    b=(directory/'room_mesh.glb').read_bytes();magic,version,length=struct.unpack_from('<4sII',b)
    assert magic==b'glTF' and version==2 and length==len(b)
    n=struct.unpack_from('<I',b,12)[0];j=json.loads(b[20:20+n]);start=20+n+8
    arrays=[np.frombuffer(b,dtype=t,count=view['byteLength']//4,offset=start+view.get('byteOffset',0)).reshape(-1,3)
            for view,t in zip(j['bufferViews'],['<f4','<f4','<u4'])]
    assert np.array_equal(arrays[0],v.astype('<f4')) and np.array_equal(arrays[2],f)
    assert all(np.isfinite(a).all() for a in arrays[:2])
    audit=read(directory/'collision-audit/report.json')
    assert all(r['agrees_with_whole_sweep'] for r in audit['speed_tests'])
    return dict(ply_sha256=hashlib.sha256((directory/'room_mesh.ply').read_bytes()).hexdigest(),
        glb_sha256=hashlib.sha256(b).hexdigest(),ply_bytes=(directory/'room_mesh.ply').stat().st_size,
        glb_bytes=len(b),triangles=len(f),speed_checks=len(audit['speed_tests']),glb_geometry_matches_ply=True)


def main():
    OUT.mkdir(parents=True,exist_ok=True)
    variants={'V2 补视角':PREVIOUS,'一致性过滤':ROOT/'consistent','轻度平滑':ROOT/'smooth',
        '定向补视角':ROOT/'targeted','4 cm 候选':ROOT/'coarse','补视角 + 一致性':ROOT/'targeted-consistent',
        'V3 高精度主资产':ROOT/'final-dense','直接简化（弃用）':ROOT/'final-light','V3 保留小片轻量显示版':ROOT/'light-preserved'}
    comparison={}
    for label,path in variants.items():
        report=read(path/'report.json');audit=read(path/'collision-audit/report.json')
        comparison[label]=dict(path=str(path.resolve()),ground=audit['ground'],obstacles=audit['obstacles'],routes=audit['routes_summary'],
            triangles=report['mesh']['triangles'],mesh=report['mesh'],validation=report['validation'],query_ms=audit['collision_query_ms'])
        if (path/'fresh-validation/report.json').exists():
            comparison[label]['fresh_validation']=fresh_stats(read(path/'fresh-validation/report.json'))
    versions={}
    for name,source in [('dense',ROOT/'final-dense'),('light',ROOT/'light-preserved')]:
        dest=OUT/name;dest.mkdir(exist_ok=True);(dest/'collision-audit').mkdir(exist_ok=True)
        for filename in ['room_mesh.ply','room_mesh.glb','report.json']:
            shutil.copyfile(source/filename,dest/filename)
        shutil.copytree(source/'collision-audit',dest/'collision-audit',dirs_exist_ok=True)
        shutil.copytree(source/'fresh-validation',dest/'fresh-validation',dirs_exist_ok=True)
        audit=read(dest/'collision-audit/report.json');audit['mesh']=str((dest/'room_mesh.ply').resolve());write(dest/'collision-audit/report.json',audit)
        report=read(dest/'report.json')
        report['method']=str(report['integrated_views'])+' accepted GS depth views -> reprojection contradiction gate / grazing normal gate -> 3 cm TSDF, 12 cm truncation -> 1 cm bounded Taubin smoothing with fixed open boundary vertices'
        if name=='light':report['method']+=' -> simplify large components, preserve all components with fewer than 10,000 faces'
        report['limitation']='Same-GS geometry only, not independent physical accuracy. Open surfaces and remaining floating fragments; no articulated physics or real-robot certification. Light version is for display; use dense for collision research.'
        write(dest/'report.json',report)
        versions[name]=verify(dest)
    baseline=np.load(PREVIOUS/'collision-audit/ground_raw.npz');current=np.load(ROOT/'final-dense/collision-audit/ground_raw.npz')
    assert np.array_equal(baseline['points'],current['points'])
    before=baseline['status']=='supported';after=current['status']=='supported'
    changes=dict(gained=int((~before&after).sum()),lost=int((before&~after).sum()),retained=int((before&after).sum()))
    filtering=read(ROOT/'targeted-consistent/manifest.json')['preprocessing']['views']
    provenance=dict(source_asset='D:/interiorgs_data/office_01/scene_yup.sog',source_sha256=read(ROOT/'targeted/report.json')['assetSha256'],
        coordinate_system='Viewer Y-up; source (x,y,z) -> viewer (x,z,-y)',units='scene units assumed metres, not independently calibrated',
        integrated_views=read(ROOT/'final-dense/report.json')['integrated_views'],views_before_consistency_gate=445,
        added_candidate_views=178,added_accepted_views_before_consistency_gate=152,
        rejected_conflicting_depth_samples=sum(v['rejected'] for v in filtering),valid_depth_samples=sum(v['valid'] for v in filtering),
        filtering='Binary confidence gating, not continuously weighted TSDF. Occluded/unknown points are not counted as contradictions.',
        evaluation='Fixed ground probes used to select supplemental cameras: development set. Sixteen additional GS validation poses never fused; seed 20260915. Same asset, not independent truth.',
        versions=versions,ground_changes_vs_v2=changes,comparison=comparison,
        simplification=read(ROOT/'light-preserved-simplification-check.json'))
    write(OUT/'provenance.json',provenance)
    shutil.copyfile(ROOT/'light-preserved-simplification-check.json',OUT/'simplification-check.json')
    with plt.rc_context({'font.size':10,'axes.spines.top':False,'axes.spines.right':False}):
        fig,axes=plt.subplots(1,3,figsize=(15,6),layout='constrained')
        for ax,npz,title in zip(axes[:2],[baseline,current],['V2 coverage / small pieces retained','V3 full-scene dense asset']):
            for mask,color,mark,label in [(npz['status']=='supported','#0072B2','.','Supported'),(npz['status']=='missing_surface','#333333','+','Missing surface'),(~np.isin(npz['status'],['supported','missing_surface']),'#D55E00','x','Height / roughness failure')]:
                ax.scatter(*npz['points'][mask].T,s=3,c=color,marker=mark,label=label,linewidths=.5)
            ax.set_title(title)
        axes[2].scatter(*current['points'].T,s=2,c='#dddddd',label='Unchanged')
        for mask,color,mark,label in [(~before&after,'#0072B2','.',f'Gained: {changes["gained"]}'),(before&~after,'#D55E00','x',f'Lost: {changes["lost"]}')]:
            axes[2].scatter(*current['points'][mask].T,s=9,c=color,marker=mark,label=label,linewidths=.6)
        axes[2].set_title('Changes at identical probe positions')
        for ax in axes:
            ax.set(aspect='equal',xlim=(-3,10.5),ylim=(-3,8),xlabel='Viewer X (assumed m)',ylabel='Viewer Z (assumed m)')
            ax.legend(fontsize=8,loc='upper center',bbox_to_anchor=(.5,-.16))
        fig.suptitle('Development-set floor probes | annotation exclusions and nominal floor, not verified walkable space')
        fig.savefig(OUT/'ground-comparison.png',dpi=160,bbox_inches='tight',facecolor='white');plt.close(fig)
    old=read(PREVIOUS/'fresh-validation/report.json');new=read(ROOT/'final-dense/fresh-validation/report.json')
    delta=np.array([b['coverage']*b['fraction_within_10cm']-a['coverage']*a['fraction_within_10cm'] for a,b in zip(old,new)])
    selected=[int(delta.argmax()),int(delta.argmin())]
    for output,index in zip(['largest-gain','largest-regression'],selected):
        name=new[index]['name'];a=Image.open(PREVIOUS/'fresh-validation'/(name+'-comparison.png'));b=Image.open(ROOT/'final-dense/fresh-validation'/(name+'-comparison.png'))
        w=a.width//3;h=a.height-32;panel=Image.new('RGB',(w*3,h+38),'#141820');draw=ImageDraw.Draw(panel)
        for i,(label,img,box) in enumerate([('Same GS RGB reference',a,(0,32,w,h+32)),('V2 mesh normals',a,(w*2,32,w*3,h+32)),('V3 dense mesh normals',b,(w*2,32,w*3,h+32))]):
            panel.paste(img.crop(box),(i*w,38));draw.text((i*w+10,12),name+' | '+label,fill='white')
        panel.save(OUT/(output+'.png'))
    rows=[]
    for label,v in comparison.items():
        fresh=v.get('fresh_validation');g=v['ground'];a=v['obstacles']['wall'];r=v['routes']
        rows.append(f'<tr><td>{label}</td><td>{v["triangles"]:,}</td><td>{g["supported_fraction"]:.2%}</td><td>{g["counts"]["missing_surface"]:,}</td><td>{a["late_or_missing"]}</td><td>{r["clear"]} / {r["blocked"]} / {r["initial_overlap"]}</td><td>{fresh["coverage"]:.2%}</td></tr>' if fresh else f'<tr><td>{label}</td><td>{v["triangles"]:,}</td><td>{g["supported_fraction"]:.2%}</td><td>{g["counts"]["missing_surface"]:,}</td><td>{a["late_or_missing"]}</td><td>{r["clear"]} / {r["blocked"]} / {r["initial_overlap"]}</td><td>未评估</td></tr>')
    dense=comparison['V3 高精度主资产'];v2=comparison['V2 补视角'];fs=dense['fresh_validation']
    text=f'''# office_01 V3 全场景 Mesh

主资产：dense/room_mesh.ply 与 dense/room_mesh.glb。轻量显示资产：light/room_mesh.ply 与 light/room_mesh.glb。坐标为现有 Viewer Y-up，场景单位按米使用，尺度未独立校准。原资产和 V2 未覆盖。

补视角后 445 个视角通过初筛；一致性过滤后 444 个视角实际参与融合（V2 为 293），3 cm 体素 / 12 cm 截断。通过其他位置的深度投影检查矛盾，只有明确矛盾才拒绝，遮挡/未知不算错；法线只辅助掠射角过滤。本次没有连续置信度加权 TSDF，没有法线先验训练，没有 IsoOctree。高精度主资产采用固定开放边界的三轮 Taubin 平滑，单顶点最多移动 1 cm，不删除小连通块、不自动封门或补未知洞。

对比 V2：地面支撑 {v2['ground']['supported_fraction']:.2%} → {dense['ground']['supported_fraction']:.2%}；缺面探针 {v2['ground']['counts']['missing_surface']} → {dense['ground']['counts']['missing_surface']}。同位置新增通过 {changes['gained']} 个，退步 {changes['lost']} 个，完整结果保存在 provenance.json。地面探针已用于确定补拍区域，属于开发数据，不能解释为真实通行面积。

16 个新验证视角未参与融合：覆盖率 {v2['fresh_validation']['coverage']:.2%} → {fs['coverage']:.2%}；误差 <=10 cm 占全部有效参考像素的比例 {v2['fresh_validation']['within10cm']:.2%} → {fs['within10cm']:.2%}。参考仍来自同一个 GS，不是真实深度。

完整包络路线 64 条：1 条无表面相交，18 条途中拦截，45 条起点相交（不能算有效通行测试）。42 组速度/步长检查一致。PLY 和 GLB 几何相同，哈希与文件字节数见 provenance.json。未进行关节运动、足端接触、实机或实时规划验证。

轻量版只简化 >=10,000 面的大连通块，小块完整保留。64 条路线的分类与主资产相同；但抽样最大表面偏差仍约 9.1 cm，不能据此认证所有薄结构。用于显示，碰撞研究默认选 dense。直接全局简化版本因删除小片而弃用；减少面数没有保证现有碰撞查询更快。

剩余问题：浮片和粗糙表面、薄腿和局部孔洞；部分缺面补出后高度不符合名义地面。参考障碍框不是真值，不能把参考射线不匹配直接称作漏检。本版是更完整的全场景研究资产，不是可直接部署的实机导航安全地图。

所有实验、相机、深度和逐点结果保存在 tmp/gs-mesh-validation/office_01-v3；scripts/refine-gs-depth-consistency.py、finish-gs-mesh.py、evaluate-gs-mesh-fresh.py、check-gs-mesh-simplification.py 与 package-gs-mesh-v3.py 保存处理和检查逻辑。
'''
    (OUT/'README.md').write_text(text,encoding='utf-8')
    html=f'''<!doctype html><meta charset="utf-8"><title>office_01 V3 全场景 Mesh</title><style>body{{max-width:1400px;margin:30px auto;padding:0 22px;background:#111b26;color:#e1ebf6;font:16px/1.7 system-ui}}a{{color:#85ceff}}table{{border-collapse:collapse;width:100%;font-size:14px}}th,td{{padding:9px;text-align:left;border-bottom:1px solid #445468}}img{{max-width:100%}}.note{{padding:18px;background:#22384c}}h1{{font-size:28px}}</style>
    <h1>office_01 · V3 全场景资产</h1><p class="note">主资产保留全部小连通块，补充定向视角，加入矛盾深度过滤与最多 1 cm 的平滑。缺面探针从 2,243 个减少到 904 个；地面支撑仅小幅改善，仍有高度/粗糙问题。本版用于碰撞研究，不代表实机导航验收通过。</p>
    <p><a href="/tools/gs-mesh/collision-review.html?version=v3-dense">高精度主资产回放</a> · <a href="dense/room_mesh.ply">主资产 PLY</a> · <a href="dense/room_mesh.glb">主资产 GLB</a> · <a href="/tools/gs-mesh/collision-review.html?version=v3-light">轻量显示版回放</a> · <a href="light/room_mesh.glb">轻量 GLB</a></p>
    <p><a href="README.md">使用说明与限制</a> · <a href="provenance.json">来源、哈希与完整数据</a> · <a href="simplification-check.json">轻量化几何检查</a></p>
    <h2>保留所有候选的结果</h2><table><tr><th>版本</th><th>三角形数</th><th>地面支撑</th><th>缺面探针</th><th>参考墙射线偏远/无命中</th><th>路线：无相交 / 拦截 / 起点相交</th><th>新视角覆盖</th></tr>{''.join(rows)}</table>
    <p>参考框是近似标注，不能把射线不匹配直接当作漏碰率；初始相交路线不计有效通行测试。所有新视角参考均来自同一个 GS。二值矛盾过滤不是连续权重融合。</p>
    <h2>地面支撑同时存在改善和退步</h2><img src="ground-comparison.png" alt="V2、V3 的同位置探针与通过状态变化"><p>新增通过 {changes['gained']} 个，失去通过 {changes['lost']} 个。缺面减少的部分位置仍然高度异常或粗糙，未用人工平面掩盖。</p>
    <h2>新视角：改善最多的例子</h2><img src="largest-gain.png" alt="按有效像素深度一致率选出的最大改善视角，GS 原图与两版法线"><h2>新视角：退步最多的例子</h2><img src="largest-regression.png" alt="相同指标下退步最多的视角，未隐藏负面结果"><p>按覆盖率 × 10 cm 内一致比例的变化选取两端例子；所有 16 视角数据见 <a href="dense/fresh-validation/report.json">逐视角报告</a>。法线图未作图像补洞或平滑。</p>
    <h2>轻量化的边界</h2><p>直接全局简化会删除小片，已弃用。新轻量版完整保留小连通块，64 条路线分类与主资产一致；抽样仍有约 9.1 cm 的最大偏差，因此用于显示，碰撞研究默认使用高精度主资产。浮片、薄腿、局部孔洞和物理接触仍需后续处理。</p>'''
    (OUT/'index.html').write_text(html,encoding='utf-8')
    print(json.dumps(dict(versions=versions,changes=changes,fresh=fs),indent=2),flush=True)


if __name__=='__main__':main()
