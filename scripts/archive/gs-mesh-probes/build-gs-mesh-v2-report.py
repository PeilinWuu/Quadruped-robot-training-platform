"""Compare fixed probes and validation views, retaining gains and regressions."""
import json
from pathlib import Path

import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
import numpy as np
from PIL import Image, ImageDraw

ROOT=Path('tmp/gs-mesh-validation/office_01-v2')
BASE=Path('tmp/gs-mesh-validation/office_01')
SELECTED='coverage-preserve'
NAMES={'baseline':'原版','coverage':'补视角 / 删除小片','coverage-preserve':'补视角 / 保留小片（建议试用）','fine':'2 cm 细网格候选','expected-depth':'期望深度候选'}


def read(path):
    return json.loads(path.read_text(encoding='utf-8'))


def main():
    data={}
    for key,label in NAMES.items():
        directory=BASE if key=='baseline' else ROOT/key
        mesh=read(directory/'report.json');audit=read(directory/'collision-audit/report.json')
        if key!='baseline':
            manifest=read(directory/'manifest.json')
            mesh['method']=manifest['depthDefinition']+' -> Open3D TSDF -> Marching Cubes'
            mesh['limitation']='Same-GS comparison only; incomplete non-watertight surfaces, with possible small floating components. No physical accuracy or navigation certification.'
            (directory/'report.json').write_text(json.dumps(mesh,indent=2),encoding='utf-8')
        validation=mesh['validation']+(read(BASE/'collision-audit/inspection-views/comparison-report.json') if key=='baseline' else [])
        data[key]=dict(label=label,mesh=mesh,audit=audit,validation={v['name']:v for v in validation})
    baseline=np.load(BASE/'collision-audit/ground_raw.npz')
    current=np.load(ROOT/SELECTED/'collision-audit/ground_raw.npz')
    assert np.array_equal(baseline['points'],current['points'])
    before=baseline['status']=='supported';after=current['status']=='supported'
    transitions=dict(gained_supported=int((~before&after).sum()),lost_supported=int((before&~after).sum()),
                     retained_supported=int((before&after).sum()),neither_supported=int((~before&~after).sum()))
    route_changes=[]
    for a,b in zip(data['baseline']['audit']['routes'],data[SELECTED]['audit']['routes']):
        assert a['id']==b['id'] and a['start']==b['start'] and a['end']==b['end']
        if a['status']!=b['status'] or a['contact_fraction']!=b['contact_fraction']:
            route_changes.append(dict(id=a['id'],before=a['status'],after=b['status'],before_fraction=a['contact_fraction'],after_fraction=b['contact_fraction']))
    summary=dict(selected=SELECTED,ground_transitions=transitions,route_changes=route_changes,
                 variants={k:dict(ground=v['audit']['ground'],routes=v['audit']['routes_summary'],triangles=v['mesh']['mesh']['triangles'],validation=v['validation']) for k,v in data.items()})
    (ROOT/'comparison.json').write_text(json.dumps(summary,indent=2,ensure_ascii=False),encoding='utf-8')
    # Fixed sampled locations, explicit missing/failed points; no interpolation.
    with plt.rc_context({'font.size':10,'axes.spines.top':False,'axes.spines.right':False}):
        fig,axes=plt.subplots(1,3,figsize=(15,5.7),layout='constrained')
        for ax,title,npz in zip(axes[:2],['Baseline','More views / small components retained'],[baseline,current]):
            for mask,label,color,marker in [(npz['status']=='supported','Supported','#0072B2','.'),(npz['status']=='missing_surface','Missing surface','#333333','+'),(~np.isin(npz['status'],['supported','missing_surface']),'Height / roughness failure','#D55E00','x')]:
                ax.scatter(*npz['points'][mask].T,s=3,c=color,marker=marker,label=label,linewidths=.5)
            ax.set_title(title);ax.legend(fontsize=8,loc='upper center',bbox_to_anchor=(.5,-.15))
        axes[2].scatter(*current['points'].T,s=2,c='#dddddd',label='Unchanged')
        for mask,label,color,marker in [(~before&after,'Gained support','#0072B2','.'),(before&~after,'Lost support','#D55E00','x')]:
            axes[2].scatter(*current['points'][mask].T,s=9,c=color,marker=marker,label=f'{label}: {int(mask.sum())}',linewidths=.7)
        axes[2].set_title('Change at identical probe positions')
        axes[2].legend(fontsize=8,loc='upper center',bbox_to_anchor=(.5,-.15))
        for ax in axes:ax.set(aspect='equal',xlabel='Viewer X (scene units, assumed m)',ylabel='Viewer Z (scene units, assumed m)',xlim=(-3,10.5),ylim=(-3,8))
        fig.suptitle('Fixed floor probe comparison | nominal floor and annotation exclusions, not verified free space')
        fig.savefig(ROOT/'ground-comparison.png',dpi=160,facecolor='white',bbox_inches='tight');fig.savefig(ROOT/'ground-comparison.svg',facecolor='white',bbox_inches='tight');plt.close(fig)
    # Identical camera / scene geometry images, no hole filling or colour smoothing.
    original=Image.open(BASE/'collision-audit/inspection-views/floor_central-comparison.png')
    selected=Image.open(ROOT/SELECTED/'floor_central-comparison.png')
    w=original.width//3;h=original.height-32
    panel=Image.new('RGB',(w*3,h+38),'#141820');draw=ImageDraw.Draw(panel)
    for i,(label,img,box) in enumerate([
        ('Same GS reference',original,(0,32,w,h+32)),
        ('Baseline mesh normals / black = no hit',original,(w*2,32,w*3,h+32)),
        ('More views / preserved small components',selected,(w*2,32,w*3,h+32))]):
        panel.paste(img.crop(box),(w*i,38));draw.text((w*i+10,12),label,fill='white')
    panel.save(ROOT/'floor-before-after.png')
    rows=[]
    for key,v in data.items():
        a=v['audit'];g=a['ground'];m=v['mesh'];val=v['validation']['floor_central']
        rows.append(f'<tr><td>{v["label"]}</td><td>{m["voxel"]*100:g} / {m["sdf_trunc"]*100:g}</td><td>{m["integrated_views"]}</td><td>{g["supported_fraction"]:.2%}</td><td>{g["counts"]["missing_surface"]:,}</td><td>{val["coverage"]:.2%}</td><td>{m["mesh"]["triangles"]:,}</td><td>{a["routes_summary"]["initial_overlap"]}</td></tr>')
    downloads=''.join(f'<li>{v["label"]}：<a href="{key}/room_mesh.ply">PLY</a> · <a href="{key}/room_mesh.glb">GLB</a> · <a href="/tools/gs-mesh/collision-review.html?version={key}">碰撞回放</a></li>' for key,v in data.items() if key!='baseline')
    selected_data=data[SELECTED]
    text=f'''# office_01 Mesh 改进实验

建议试用 coverage-preserve：增加 125 个候选相机（新增 105 个通过过滤），保留 3 cm 体素 / 12 cm 截断距离，并保留小连通块。总计融合 293 视角，原版 188。原 GS 和基线资产未覆盖。

固定地面探针 18,409 个：通过率 {data['baseline']['audit']['ground']['supported_fraction']:.2%} → {selected_data['audit']['ground']['supported_fraction']:.2%}。新增通过 {transitions['gained_supported']} 个，同时退步 {transitions['lost_supported']} 个。不能解释为真实可行走面积占比。

中央地面保留验证视角覆盖率 {data['baseline']['validation']['floor_central']['coverage']:.2%} → {selected_data['validation']['floor_central']['coverage']:.2%}。覆盖并不意味着深度正确，需同时看误差和支撑探针。

选择理由：补视角的受控实验改善地面连续性和部分参考障碍射线。保留小片避免纯面积阈值删除潜在障碍，但保留了噪声，不代表已确认每片都真实。细网格方案同时更改体素、截断距离和清理阈值，不能把失败只归因于体素。期望深度方案采用原始 PLY / CUDA 渲染器，与 SOG / PlayCanvas 不构成单因素对照，且更平滑不等于更准确。

仍有局部退步、粗糙表面、浮片、薄障碍和孔洞。期望深度候选初始相交路线较多，部分保留视角深度误差也增大，因此暂不推荐替换。所有版本使用同一批 64 路线；初始相交不是有效通行测试，不可把拦截数直接当成功率。场景尺度沿用现有约定，未独立校准。

这次没有训练 DN-Splatter、没有使用学习法线先验、没有 IsoOctree，也没有完成物理接触或实机安全验证。严格法线与多视角置信度融合留作下一阶段。现阶段得到的是地面连续性更好的碰撞研究候选，不能直接认证导航可用。

复现：运行 scripts/prepare-gs-mesh-v2.py；用 GS_MESH_CAMERAS 指向 cameras.json、GS_MESH_OUTPUT 指向 extra-views 后运行 capture-gs-mesh-depth.mjs；按 tools/gs-mesh/README.md 的 V2 命令融合与审计。comparison.json 保存逐位置和路线变化。
'''
    (ROOT/'README.md').write_text(text,encoding='utf-8')
    html=f'''<!doctype html><meta charset="utf-8"><title>GS Mesh 改进实验</title><style>body{{max-width:1350px;margin:32px auto;padding:0 22px;background:#101923;color:#e2ebf5;font:16px/1.7 system-ui}}h1{{font-size:28px}}a{{color:#86ccff}}table{{border-collapse:collapse;width:100%;font-size:14px}}th,td{{padding:9px;border-bottom:1px solid #445568;text-align:left}}img{{max-width:100%;height:auto}}.note{{background:#213346;padding:16px}}code{{color:#a4d9ff}}</style>
    <h1>GS → Mesh：补视角带来可测量的改善</h1><p class="note">建议试用 <b>补视角 / 保留小片</b>。固定地面支撑探针通过率从 72.91% 提高到 {selected_data['audit']['ground']['supported_fraction']:.2%}；这是几何测试结果，不是实机通行认证。原版已保留，可随时切换对照。</p>
    <p><a href="/tools/gs-mesh/collision-review.html?version={SELECTED}">打开新版碰撞回放</a> · <a href="comparison.json">完整对比数据</a> · <a href="README.md">实验说明</a></p>
    <h2>同一批探针和保留验证相机</h2><table><thead><tr><th>版本</th><th>体素 / 截断 cm</th><th>融合视角</th><th>地面通过</th><th>缺面探针</th><th>中央视角覆盖</th><th>三角形</th><th>起点相交 / 64</th></tr></thead><tbody>{''.join(rows)}</tbody></table>
    <p>地面候选位置来自房间轮廓减去家具参考框，不是经人工确认的自由空间。期望深度使用原始 PLY 和另一套渲染器；细网格改变了多项参数，均不属于单因素对照。缺面减少可能转化成高度/粗糙失败，不能单看覆盖率。</p>
    <h2>中央地面：同一相机，原图与 Mesh 法线</h2><img src="floor-before-after.png" alt="相同视角的 GS 原图、原版 Mesh 法线、新版 Mesh 法线，黑色为无交点"><p>原版没有命中的孔洞在新版明显减少；图像未补洞或平滑。</p>
    <h2>同时保留改善和退步的位置</h2><img src="ground-comparison.png" alt="原版、新版与相同位置支撑变化"><p>新增通过 {transitions['gained_supported']} 个，失去通过 {transitions['lost_supported']} 个。细节见 comparison.json。薄腿、浮片、边界和闭门状态仍需逐项复核。</p>
    <h2>资产与回放</h2><ul>{downloads}</ul><p>所有候选均重跑完整包络扫掠、地面、参考障碍射线和速度/步长测试。碰撞回放使用保存的结果，尚未接入实时物理仿真。保留小片会同时保留噪声；未执行法线先验训练、IsoOctree 或物理接触测试。</p>'''
    (ROOT/'index.html').write_text(html,encoding='utf-8')
    print(json.dumps(dict(selected=SELECTED,transitions=transitions,routes=selected_data['audit']['routes_summary']),indent=2))


if __name__=='__main__':main()
