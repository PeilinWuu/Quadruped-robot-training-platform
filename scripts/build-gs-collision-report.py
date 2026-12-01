"""Build the human-readable report from saved collision measurements."""
import html
import json
from pathlib import Path

root=Path('tmp/gs-mesh-validation/office_01/collision-audit')
report=json.loads((root/'report.json').read_text(encoding='utf-8'))
ground=report['ground']; counts=ground['counts']; timing=report['collision_query_ms']; cleaning=report['cleaning']
speed=report['speed_tests']; turns=report['turns']
status_labels={'clear':'无表面相交','blocked':'途中拦截','initial_overlap':'起点相交（不计有效通行）'}
route_rows=''.join(f'<tr><td>{html.escape(r["id"])}</td><td>{status_labels[r["status"]]}</td><td>{r["length"]:.2f}</td><td>{"—" if r["contact_fraction"] is None else format(r["contact_fraction"]*r["length"],".3f")}</td></tr>' for r in report['routes'])
observations={
 'floor_central':'确认存在提取缺口：GS 向下深度中心约 0.800 米，对应名义地面；Mesh 有成片无命中区域。坐标 X=4.20、Z=3.40。',
 'floor_good':'对照位置 X=5.10、Z=2.10：GS 与 Mesh 的地面较一致，仍能看到边缘的小缺口。',
 'door_front':'结构标注为门洞，但 GS 原画面可见关闭的门。拦截与可见门面一致，不能据此判为 Mesh 错误封门。',
 'door_side':'侧门区域需要检查低矮门槛与地面噪声；包络下沿为 5 cm，无法等同于 Go2 的实际跨越能力。',
 'door_west':'另一处门洞区域的接触接近地面，应在处理地面噪声后复测，尚未确认是否误挡。',
}
manual={'confirmed':['GS-depth-present / mesh-missing patch near X=4.20, Z=3.40',
                     'Front structural opening has a visibly closed door'],
        'inconclusive':['floor_between_tables: centre GS depth about 5.7cm; camera too near a surface',
                        'ground_contact: centre GS depth about 8.4cm; camera too near a surface',
                        'partition: centre GS depth invalid',
                        'floor_west: atypical depth and blurred view; floor identity unconfirmed'],
        'scope':'Same-GS consistency and geometric query validation; no independent real-world truth or physics dynamics.'}
(root/'manual-review.json').write_text(json.dumps(manual,ensure_ascii=False,indent=2),encoding='utf-8')
images=''.join(f'<figure><img src="inspection-views/{name}-comparison.png" alt="左：GS RGB；中：GS 深度；右：Mesh 法线。{html.escape(text)}"><figcaption>{html.escape(text)}</figcaption></figure>' for name,text in observations.items())
summary=f'''# office_01 Mesh 碰撞验证结果

结论：已能进行真实三角面碰撞查询，但首版 Mesh 尚不适合单独承担 Go2 的全场景碰撞与地面支撑。

本轮只测试离线几何：地面射线、完整刚体包络移动、保守转向，以及不同帧步长的一致性。
没有替换生产碰撞，没有执行刚体掉落、足端力、摩擦、站立或真实 Go2 动力学测试。
几何阶段已发现地面缺口，因此物理接触阶段暂不作为通过项。

## 地面

- 名义地面候选位置：{ground['candidate_count']:,}，间距 5 cm；不等于已确认可行走位置。
- 支撑代理检查通过：{counts['supported']:,}（{ground['supported_fraction']:.2%}）。
- 至少一条射线无表面命中：{counts['missing_surface']:,}。
- 其他高度或缺口异常：{counts['height_or_gap']:,}；局部高差异常：{counts['rough_patch']:,}。
- 每点检查 4 cm 方形内 9 条向下射线，从 25 cm 高度开始。
- 检查阈值：相对名义零高度 ±5 cm，9 点最大高差不超过 3 cm。
- 候选区来自房间多边形，扣除低位物体标注包围盒及 5 cm 边距。标注不完整，不能把所有异常叫作真实可走地面的缺口。
- X=4.20、Z=3.40 的新 GS 深度视角确认存在有 GS 表面、Mesh 缺失的局部案例。

## 移动、转向与速度

- 刚体包络：长 0.76 m、宽 0.36 m，障碍高度带 0.05–0.55 m，缩放 1，未加额外安全余量。
- {len(report['routes'])} 条路线：{report['routes_summary']['blocked']} 条途中拦截、{report['routes_summary']['clear']} 条无相交、{report['routes_summary']['initial_overlap']} 条起点已相交。
- 起点相交不是碰撞失败率；可能是真实家具占位、采样起点不合适或几何噪声。
- 运动检查查询完整平移包络，与只检查起点和终点不同。
- {len(speed)} 组速度/更新频率组合（0.2 / 0.5 / 1.0 m/s，10 / 30 Hz）与整段扫掠的有无碰撞判断全部一致：{all(r['agrees_with_whole_sweep'] for r in speed)}。
- 该结果验证查询方法在所选路线上的帧步长一致性，不验证 Mesh 没有漏建障碍。
- 转向 {len(turns)} 处：{sum(t['status']=='clear_180deg' for t in turns)} 处可转 180°、{sum(t['status']=='blocked' for t in turns)} 处被拦截、{sum(t['status']=='initial_overlap' for t in turns)} 处初始相交。采用 1° 中点包络并按角点运动上界扩张，可能略提前拦截。
- 单次 CPU 碰撞查询中位数 {timing['median']:.2f} ms，P95 {timing['p95']:.2f} ms，最慢 {timing['maximum']:.1f} ms。包括大小不同的静态及扫掠包络；不是浏览器/控制器集成性能承诺。

## 标注对照与清理影响

- 墙体 2296、桌腿近似 240、沙发近似 624 条射线。详细结果见 report.json 与 obstacle_probes.json。
- 墙体射线距离预设参考面 ±10 cm 算近参考面；提前超过 10 cm 是更近表面；晚到或无命中单列。它们不是几何精度或漏检率。
- 桌腿旧标注是人为近似，沙发为包围盒；不应把分歧直接判为 Mesh 错误。
- 正门在 GS 图像中关闭；结构门洞标注不等于当前可通行。
- 清理前后 {cleaning['probes']} 条射线中，{cleaning['changed_over_3cm']} 条变化超过 3 cm 或命中状态改变。
- {cleaning['cleaned_late_raw_near']} 条在原始 Mesh 能接近参考面命中，清理后晚到/缺失。
- {cleaning['ground_centres_missing_clean_but_present_raw']} 个地面中心点在清理后失去原始 Mesh 中的命中；{cleaning['ground_patches_missing_clean_but_complete_raw']} 个地面采样片由完整命中变为部分缺失。
- 原始版也有缺口；保留原始版不能自动解决支撑问题。

## 下一步

1. 优先对确认的地面缺口补充低位/俯视采样，然后重做 TSDF，并重复这套固定测试。
2. 为碰撞资产保留细小连通块，或通过物体语义/多视角支持筛选，避免按面数直接删除。
3. 在人工复核为畅通的通道建立测试路线，分别记录原始版、修订版和标注的结果。
4. 几何问题解决后，再构建适配物理引擎的碰撞表示，执行足端接触和站立行走测试。

## 复现

```powershell
D:/anaconda/envs/fire_gaussian_win/python.exe scripts/test-gs-mesh-collision.py
D:/anaconda/envs/fire_gaussian_win/python.exe scripts/build-gs-collision-report.py
```

3D 离线回放需要 Vite 开发服务器，并在 public/gs/local/collision-review.sog 放置 scene_yup.sog 的本地副本。
页面：/tools/gs-mesh/collision-review.html。回放使用保存的计算结果，不是实时碰撞求解。

输入 Mesh SHA256：{report['mesh_sha256']}。
原始数据：ground.csv、ground_raw.npz、ground_before_cleanup.npz、obstacle_probes.json、routes.json、report.json。
查看方法：三角面/OBB 的 SAT 精确相交；固定朝向沿长轴平移的扫掠体为扩长 OBB；首次接触二分精度 2 mm。
实现测试：{report['implementation_tests']}。
单位沿用场景米制约定，尚未独立校准。图中灰框为物体标注包围盒，黑线为结构轮廓；无平滑或插值。
'''
(root/'README.md').write_text(summary,encoding='utf-8')
page=f'''<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>office_01 Mesh 碰撞验证报告</title><style>
body{{margin:0;background:#f3f6fa;color:#183045;font:16px system-ui,"Microsoft YaHei",sans-serif}}main{{max-width:1250px;margin:auto;padding:32px}}h1{{font-size:30px}}h2{{margin-top:36px;font-size:23px}}p,li{{line-height:1.8}}.cards{{display:grid;grid-template-columns:repeat(4,1fr);gap:14px}}.card,section{{background:white;padding:20px;border-radius:12px}}.card strong{{display:block;font-size:28px}}.card span{{color:#486176;font-size:14px}}.finding{{border-left:5px solid #b54b13;padding-left:18px}}img{{max-width:100%;height:auto}}figure{{margin:25px 0;background:white;padding:15px;border-radius:10px}}figcaption{{line-height:1.7;margin-top:10px}}table{{border-collapse:collapse;width:100%;background:white;font-size:14px}}td,th{{text-align:left;padding:10px;border-bottom:1px solid #dae1e9}}th{{background:#dfebf4}}a{{color:#075c99}}details{{margin-top:24px}}.scroll{{overflow:auto}}@media(max-width:750px){{.cards{{grid-template-columns:repeat(2,1fr)}}main{{padding:18px}}}}
</style></head><body><main><h1>office_01 Mesh 碰撞验证</h1><p>已完成离线几何测试。<strong>当前 Mesh 能做碰撞查询，但尚不能单独承担全场景地面支撑与避障。</strong></p>
<div class="cards"><div class="card"><strong>{ground['supported_fraction']:.1%}</strong><span>地面候选位置通过支撑代理检查</span></div><div class="card"><strong>20 / 64</strong><span>路线途中拦截；另有 43 条起点相交</span></div><div class="card"><strong>{len(speed)} / {len(speed)}</strong><span>帧步长组合与整段扫掠判断一致</span></div><div class="card"><strong>{timing['p95']:.2f} ms</strong><span>离线 CPU 查询 P95；最慢 {timing['maximum']:.0f} ms</span></div></div>
<p class="finding">确认案例：X=4.20、Z=3.40 附近，GS 向下深度有地面表面，但提取 Mesh 出现孔洞。正门则在 GS 中呈关闭状态，碰撞拦截不能叫作错误封门。</p>
<p><a href="/tools/gs-mesh/collision-review.html">打开 3D 路线回放（需开发服务器）</a> · <a href="README.md">完整方法与结论</a> · <a href="report.json">原始统计</a> · <a href="ground.csv">地面逐点数据</a></p>
<h2>检查范围与结果</h2><section><ul><li>地面：{ground['candidate_count']:,} 个候选位置，每点 9 条射线；通过 {counts['supported']:,}，部分或全部无命中 {counts['missing_surface']:,}，其他高度异常 {counts['height_or_gap']:,}，局部高差异常 {counts['rough_patch']:,}。</li><li>候选区域扣除了低位物体标注包围盒，但未逐点确认可行走。73% 不是全房间实际地面完整率。</li><li>机器人包络 0.76 × 0.36 米，障碍高度带 0.05–0.55 米。64 条路线：20 条途中拦截、1 条无相交、43 条起点相交；后者排除出有效通行结果。</li><li>转向：8 处可转 180°、3 处拦截、1 处初始相交。未测试腿部关节、摩擦、掉落或动态行走。</li><li>清理删除小连通块后，49 个地面中心点失去原始网格中的命中。应保留原始版本并复核细障碍。</li></ul></section>
<figure><img src="collision_audit.png" alt="三张平面图：地面候选点的支撑状态、墙面射线与标注的分歧、64条机器人包络路线；灰框是物体标注。"><figcaption>蓝色为支撑或近参考面，橙/紫/黑色标出不同异常；灰色区域是标注物体包围盒。异常和标注分歧都保留，没有插值填补。</figcaption></figure>
<h2>回看问题位置</h2><p>各图依次为 GS RGB、GS 深度和 Mesh 法线。右图黑色是射线没有命中 Mesh，不是暗色材质。</p>{images}
<h2>结论边界</h2><section><p>参考来自同一场景的结构标注、旧障碍盒和新增 GS 视角，不能代替独立几何真值。相同 GS 的回看能确认提取缺失，却不能证明现实环境中的精度。射线检查和刚体包络检查也不能代替足端物理接触。</p><p>建议先补地面采样、改进小连通块处理，再用固定路线复测；当前阶段不替换应用已有碰撞。</p><p>有四个新增检查视角因近表面、无效中心深度或画面无法确认地面，未列入确认案例；详见 <a href="manual-review.json">人工检查记录</a>，原始视角全部保留。</p></section>
<details><summary>展开全部路线结果（可核查起点相交）</summary><div class="scroll"><table><thead><tr><th>路线</th><th>结果</th><th>长度 / m</th><th>首次接触距离 / m</th></tr></thead><tbody>{route_rows}</tbody></table></div></details>
</main></body></html>'''
(root/'index.html').write_text(page,encoding='utf-8')
print(root/'index.html')
