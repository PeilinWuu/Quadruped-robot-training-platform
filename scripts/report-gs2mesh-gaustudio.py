# -*- coding: utf-8 -*-
"""Package controlled GS2Mesh/GauStudio adapter comparisons, including failures."""
import hashlib,json,runpy,shutil
from pathlib import Path
import numpy as np
import open3d as o3d
from PIL import Image,ImageDraw
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt

ROOT=Path('tmp/gs-mesh-validation/office_01-v4').resolve()
OUT=Path('data/gs-mesh/office_01-v4').resolve()
F=runpy.run_path(str(Path(__file__).with_name('fuse-gs-mesh-depth.py')))
def read(p):return json.loads(p.read_text(encoding='utf-8'))
def write(p,v):p.write_text(json.dumps(v,indent=2,ensure_ascii=False,allow_nan=False),encoding='utf-8')


def main():
    OUT.mkdir(parents=True,exist_ok=True)
    baseline=Path('data/gs-mesh/office_01-v3/dense');median=ROOT/'gaustudio-median'
    names={'v3':baseline,'gaustudio-median':median,'local-median':ROOT/'local-median','stereo-dlnr':ROOT/'stereo-dlnr'}
    report={name:read(p/'report.json') for name,p in names.items()}
    full={name:read(path/'collision-audit/report.json') for name,path in [('v3',baseline),('gaustudio-median',median)]}
    fresh={name:read(path/'fresh-validation/report.json') for name,path in [('v3',baseline),('gaustudio-median',median)]}
    aggregate={}
    for name,rows in fresh.items():
        total=sum(r['reference_pixels'] for r in rows)
        aggregate[name]=dict(coverage=sum(r['covered_pixels'] for r in rows)/total,
            agreement10cm_all_reference=sum(r['covered_pixels']*r['fraction_within_10cm'] for r in rows)/total)
    old=np.load(baseline/'collision-audit/ground_raw.npz');new=np.load(median/'collision-audit/ground_raw.npz')
    assert np.array_equal(old['points'],new['points']);before=old['status']=='supported';after=new['status']=='supported'
    transition=dict(gained=int((~before&after).sum()),lost=int((before&~after).sum()))
    # Local support at the same pre-existing candidate locations; no full-room
    # success rate is computed for the 18-view local reconstructions.
    mask=(np.abs(old['points'][:,0]-4.2)<.55)&(np.abs(old['points'][:,1]-3.4)<.55)
    points=old['points'][mask];offsets=np.array([(x,z) for x in [-.02,0,.02] for z in [-.02,0,.02]])
    sampled=points[:,None]+offsets;origins=np.stack([sampled[...,0],np.full(sampled.shape[:-1],.25),sampled[...,1]],-1)
    rays=np.concatenate([origins,np.broadcast_to([0,-1,0],origins.shape)],-1).astype(np.float32)
    local={}
    for name,path in names.items():
        mesh=o3d.io.read_triangle_mesh(str(path/'room_mesh.ply'));scene=o3d.t.geometry.RaycastingScene();scene.add_triangles(o3d.t.geometry.TriangleMesh.from_legacy(mesh))
        hit=scene.cast_rays(o3d.core.Tensor(rays.reshape(-1,6)))['t_hit'].numpy().reshape(-1,9)
        finite=np.isfinite(hit).all(1);height=.25-hit;support=finite&(np.abs(height)<=.05).all(1)
        spread=np.full(len(points),np.inf);spread[finite]=np.ptp(height[finite],axis=1);support&=spread<=.03
        local[name]=dict(candidate_count=len(points),supported=int(support.sum()),missing=int((~finite).sum()))
    # Matched native RGB/pixel calibration panels. Fixed depth colour range 0..4m;
    # invalid observations are black, >4m saturated and labelled explicitly.
    stereo_manifest=read(ROOT/'stereo-dlnr/manifest.json');frames={f['id']:f for f in stereo_manifest['frames']}
    median_manifest=read(ROOT/'local-median/manifest.json');mf={f['id']:f for f in median_manifest['frames']}
    panels=[]
    for name in ['floor_1','legs_1','door_1']:
        left=Image.open(ROOT/'stereo-pairs/rgb'/(name+'.png')).convert('RGB');w,h=left.size
        m=F['read_depth'](ROOT/'local-median',mf[name]);s=F['read_depth'](ROOT/'stereo-dlnr',frames[name])
        panel=Image.new('RGB',(w*3,h+34),'#15202d');draw=ImageDraw.Draw(panel);panel.paste(left,(0,34))
        for column,(label,depth) in enumerate([('GauStudio median',m),('DLNR stereo / L-R mask',s)],1):
            colors=np.rint(plt.get_cmap('viridis')(np.clip(depth/4,0,1))[...,:3]*255).astype(np.uint8);colors[depth<=0]=0
            panel.paste(Image.fromarray(colors),(column*w,34));draw.text((column*w+10,10),label+' | 0..4m (>=4m clipped)',fill='white')
        draw.text((10,10),name+' | Native GS RGB',fill='white');panel.save(OUT/(name+'.png'));panels.append(panel)
    combined=Image.new('RGB',(panels[0].width,sum(p.height for p in panels)),'#15202d');y=0
    for p in panels:combined.paste(p,(0,y));y+=p.height
    combined.save(OUT/'local-depth-comparison.png')
    dest=OUT/'median';dest.mkdir(exist_ok=True)
    for filename in ['room_mesh.ply','room_mesh.glb','report.json']:shutil.copyfile(median/filename,dest/filename)
    shutil.copytree(median/'collision-audit',dest/'collision-audit',dirs_exist_ok=True)
    shutil.copytree(median/'fresh-validation',dest/'fresh-validation',dirs_exist_ok=True)
    audit=read(dest/'collision-audit/report.json');audit['mesh']=str(dest/'room_mesh.ply');write(dest/'collision-audit/report.json',audit)
    for name in ['local-median','stereo-dlnr']:
        target=OUT/name;target.mkdir(exist_ok=True)
        for filename in ['room_mesh.ply','room_mesh.glb','report.json']:shutil.copyfile(ROOT/name/filename,target/filename)
    inference=read(ROOT/'stereo-dlnr/manifest.json')['inference'];groups={}
    for group in ['floor','legs','door']:
        rows=[r for r in inference if r['id'].startswith(group+'_')]
        groups[group]=dict(views=len(rows),valid_fraction_mean=float(np.mean([r['valid_fraction'] for r in rows])))
    sources=dict(gs2mesh=dict(url='https://github.com/yanivw12/gs2mesh',commit='560f3e8a2349aaad24fe9444ef1ca2770aeec5ab'),
        dlnr=dict(url='https://github.com/David-Zhao-1997/High-frequency-Stereo-Matching-Network',commit='c10475fe30ff198781ecc7c712c24c781ff05096'),
        gaustudio=dict(url='https://github.com/GAP-LAB-CUHK-SZ/gaustudio',commit='132d749d863f11a6f158aa10c617ea4afc5b7268'))
    output=dict(sources=sources,full_scene_audits=full,fresh_validation_aggregate=aggregate,ground_transitions_vs_v3=transition,
        local_floor_roi=local,stereo_groups=groups,mesh_reports=report,camera_check=read(ROOT/'camera-check.json'),
        weights_sha256=read(ROOT/'stereo-dlnr/manifest.json')['weights_sha256'],
        limitations=['Adapters, not complete paper reproductions.','GauStudio renderer is upstream; VDBFusion unavailable, Open3D used at matched 3cm/12cm settings.',
            'DLNR inference follows GS2Mesh 10-iteration bidirectional settings; native renderer and 12cm fixed stereo baseline are adapted.',
            'Local methods use identical 18 left poses; whole-scene V3 must not be compared as if it had the same coverage budget.',
            'GS depth / approximate annotations are not independent geometry truth; median-vs-V3 changes renderer/source encoding as well as depth.',
            'No wholesale replacement of V3; stereo is not expanded because thin-leg region loses many pixels and door depth disagreement worsens.'])
    write(OUT/'comparison.json',output)
    for name in names:
        if name=='v3':continue
        output_hash={f:hashlib.sha256((names[name]/f).read_bytes()).hexdigest() for f in ['room_mesh.ply','room_mesh.glb']}
        write((dest if name=='gaustudio-median' else OUT/name)/'hashes.json',output_hash)
    rows=''.join(f'<tr><td>{name}</td><td>{data["ground"]["supported_fraction"]:.2%}</td><td>{data["ground"]["counts"]["missing_surface"]}</td><td>{aggregate[name]["coverage"]:.2%}</td><td>{aggregate[name]["agreement10cm_all_reference"]:.2%}</td></tr>' for name,data in full.items())
    local_rows=''.join(f'<tr><td>{name}</td><td>{v["supported"]} / {v["candidate_count"]}</td><td>{v["missing"]}</td></tr>' for name,v in local.items())
    comparisons=[]
    for view in ['floor_central','door_front','table']:
        for name in ['local-median','stereo-dlnr']:
            v=next(v for v in report[name]['validation'] if v['name']==view)
            comparisons.append(f'<tr><td>{view}</td><td>{name}</td><td>{v["coverage"]:.2%}</td><td>{v["median_abs_depth_error"]*100:.2f}</td><td>{v["p95_abs_depth_error"]*100:.2f}</td></tr>')
    description=f'''# GS2Mesh / GauStudio 适配实验

完成两个可运行实验，而非完整论文复现。GS2Mesh：原始 Gaussian PLY 渲染 18 组平行双目，基线 12 cm，官方 DLNR Middlebury 权重，10 次迭代，左右 3 像素一致性掩码；局部深度用 Open3D TSDF 融合。GauStudio：编译官方中值深度渲染器，导出全场景 445 个候选输入视角，再用同一 Open3D 3 cm 体素 / 12 cm 截断融合。原版 VDBFusion 在 Windows/Python 环境没有匹配分发包，因此未运行其原版 CLI；不宣称完整 GauS 复现。

全场景中值候选地面通过率 {full['gaustudio-median']['ground']['supported_fraction']:.2%}，V3 为 {full['v3']['ground']['supported_fraction']:.2%}；新增通过 {transition['gained']} 个，失去通过 {transition['lost']} 个。新验证视角 10 cm 内深度一致率反而从 {aggregate['v3']['agreement10cm_all_reference']:.2%} 降至 {aggregate['gaustudio-median']['agreement10cm_all_reference']:.2%}，因此不整体替换 V3。原始 PLY 和渲染器与 V3 的 SOG/PlayCanvas 不同，不是单变量对照。

双目地面保留像素较多，但桌腿区域平均有效比例只有 {groups['legs']['valid_fraction_mean']:.2%}；同 18 视角的门口验证中，双目深度一致性劣于中值深度。未扩展成全场景双目资产；局部网格不能当全场景使用。所有验证深度依然来自同一个 GS，不能判为物理真值。

可查看 median/room_mesh.glb 的全场景候选。local-median/ 和 stereo-dlnr/ 为局部实验资产。原 V3 保留。comparison.json 保存完整指标、来源提交、权重哈希、相机解析检查和适配边界。

复现脚本：build-gaustudio-probe.cmd（只在实验目录构建扩展），probe-gs2mesh-gaustudio.py，infer-gs2mesh-probe.py，check-gaustudio-camera.py，fuse-gs-mesh-depth.py，test-gs-mesh-collision.py，evaluate-gs-mesh-fresh.py，report-gs2mesh-gaustudio.py。权重和依赖在 tmp/gs-mesh-validation/office_01-v4，未替换生产渲染器或共享 Python 包。编译使用 CUDA 11.8 / MSVC 14.44 的兼容检查覆盖；合成两层深度和双目投影检查已通过，不代表其他硬件兼容认证。
'''
    (OUT/'README.md').write_text(description,encoding='utf-8')
    html=f'''<!doctype html><meta charset="utf-8"><title>GS2Mesh / GauStudio 实验</title><style>body{{max-width:1360px;margin:30px auto;padding:0 22px;background:#12202d;color:#e1ecf6;font:16px/1.7 system-ui}}a{{color:#8bd0ff}}table{{border-collapse:collapse;width:100%}}td,th{{border-bottom:1px solid #485d70;padding:10px;text-align:left}}img{{max-width:100%;height:auto}}.note{{background:#223b4e;padding:18px}}</style>
    <h1>已有 GS 资产：两条新提取路线实测</h1><p class="note">中值深度改善地面支撑，但全场景深度一致性有退步；双目方法在地面可用，在桌腿和门口未显示全面优势。保留 V3，新增可独立查看的中值深度候选。</p>
    <p><a href="/tools/gs-mesh/collision-review.html?version=v4-median">查看中值深度全场景候选</a> · <a href="median/room_mesh.ply">候选 PLY</a> · <a href="median/room_mesh.glb">候选 GLB</a> · <a href="comparison.json">完整数据与来源</a> · <a href="README.md">复现与限制</a></p>
    <h2>全场景：V3 与 GauStudio 中值深度适配</h2><table><tr><th>版本</th><th>地面支撑</th><th>缺面探针</th><th>新视角覆盖</th><th>10 cm 内一致 / 全部有效参考像素</th></tr>{rows}</table><p>同位置新增通过 {transition['gained']}，退步 {transition['lost']}。这不是原版 GauS：融合后端使用 Open3D，且源编码和渲染器发生改变。参考深度也不是真值。</p>
    <h2>局部：相同 18 个左相机和融合参数</h2><table><tr><th>保留验证视角</th><th>方法</th><th>覆盖</th><th>深度差中位数 cm</th><th>P95 cm</th></tr>{''.join(comparisons)}</table><p>只有地面、桌腿、门口附近有局部采集；视野中未重建区域不应被解释为全场景失败率。较少深度差也只代表更接近 GS 参考。</p>
    <h2>中央地面同位置探针</h2><table><tr><th>版本</th><th>通过 / 候选</th><th>缺面</th></tr>{local_rows}</table>
    <h2>原始 RGB、中值深度和双目深度</h2><img src="local-depth-comparison.png" alt="三个区域原始渲染RGB、中值深度及双目深度，黑色代表无效，统一0到4米色标"><p>色标：紫色近、黄色远；超过 4 m 饱和显示，黑色无效。桌腿双目平均有效像素比例 {groups['legs']['valid_fraction_mean']:.2%}，不能用平滑外观替代薄结构验证。</p>
    <p>局部资产：<a href="stereo-dlnr/room_mesh.ply">双目 PLY</a> · <a href="local-median/room_mesh.ply">同视角中值 PLY</a>。当前阶段不替换 V3，不将局部双目 Mesh 当作全场景碰撞资产。</p>'''
    (OUT/'index.html').write_text(html,encoding='utf-8')
    print(json.dumps(dict(aggregate=aggregate,transition=transition,local=local,groups=groups),indent=2),flush=True)


if __name__=='__main__':main()
