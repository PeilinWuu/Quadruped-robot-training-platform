"""Validate and document an explicitly hypothetical low ignition difficulty table."""
import json,shutil
from pathlib import Path
import numpy as np
from scipy.sparse import load_npz
from chair_table_easy_ignition import ROOT,CASES
from chair_material_study import TOOLS,BASE,write,sha

old=BASE.parent/'chair-table-sensitivity-v1/baseline'
paths={'baseline':old,**{k:ROOT/k for k in CASES}}
runs={k:json.loads((p/'solid-report.json').read_text()) for k,p in paths.items()}
baseline=runs['baseline'];easy=runs['easy'];half=json.loads((ROOT/'easy-half/solid-report.json').read_text())
base_states=np.load(old/'material-states.npz');base_config=json.loads((old/'materials.json').read_text())
for k,p in paths.items():
    states=np.load(p/'material-states.npz');r=runs[k]
    np.testing.assert_array_equal(states['position'],base_states['position'])
    np.testing.assert_array_equal(states['owner'],base_states['owner'])
    np.testing.assert_array_equal(states['pilot'],base_states['pilot'])
    delta=load_npz(p/'initial-heat.npz')-load_npz(old/'initial-heat.npz')
    assert not delta.nnz or abs(delta.data).max()<1e-12
    assert not states['pilot'][states['owner']==113].any()
    assert np.isfinite(states['states']).all() and r['maxMassErrorKg']<1e-7
    config=json.loads((p/'materials.json').read_text())
    for mat in ['wood_frame','wood_back','seat_cover_foam']:assert config['materials'][mat]==base_config['materials'][mat]
    for key in ['density','moistureRatio','layers','heatOfCombustion','combustionEfficiency']:
        assert config['materials']['table_wood'][key]==base_config['materials']['table_wood'][key]
assert runs['no-cross']['tableFirstIgnition'] is None and runs['no-cross']['tablePeakHRRW']==0
assert abs(half['tableFirstIgnition']-easy['tableFirstIgnition'])<.1
assert abs(half['tablePeakHRRW']/easy['tablePeakHRRW']-1)<.01
assert easy['tableFirstIgnition']<baseline['tableFirstIgnition']
assert runs['cut-45']['lastSampleAbove1W']<easy['lastSampleAbove1W']
verification=dict(passed=True,sameGeometry=True,sameInitialHeatMatrix=True,sameChairMaterials=True,sameTableDensityMoistureMassAndHeatOfCombustion=True,
 noTablePilot=True,matchedNoCrossTablePeakW=0,halfDtIgnitionDeltaS=half['tableFirstIgnition']-easy['tableFirstIgnition'],
 halfDtPeakRelativeDifference=half['tablePeakHRRW']/easy['tablePeakHRRW']-1,
 tableAreaIncreasePercent=(easy['tableIgnitedAreaM2']/baseline['tableIgnitedAreaM2']-1)*100,
 tablePeakIncreasePercent=(easy['tablePeakHRRW']/baseline['tablePeakHRRW']-1)*100)
write(ROOT/'verification.json',verification)
write(ROOT/'comparison.json',runs)
labels={'baseline':'原材料','kinetics':'只加快热解：E = 115 kJ/mol','gates':'只降低点燃/维持判据','easy':'组合易引燃：E = 110 kJ/mol + 低判据','no-cross':'易引燃材料：始终关闭跨物体传热','cut-45':'易引燃材料：45 秒切断跨物体传热'}
rows=''
for k,r in runs.items():
    ignition='未点燃' if r['tableFirstIgnition'] is None else f"{r['tableFirstIgnition']:.2f}"
    rows+=f"<tr><td>{labels[k]}</td><td>{ignition}</td><td>{r['tablePeakHRRW']/1000:.3f}</td><td>{r['tableIgnitedAreaM2']*10000:.2f}</td><td>{r['lastSampleAbove1W'] if r['lastSampleAbove1W'] is not None else '—'}</td></tr>"
data=[dict(name=labels[k],curve=[[r['time'],next(o['hrrW'] for o in r['objects'] if o['id']==113)/1000] for r in runs[k]['rows']]) for k in ['baseline','kinetics','gates','easy','cut-45','no-cross']]
html='''<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>桌子易引燃材料对照</title><style>
body{background:#0e1720;color:#e2eaf2;font:16px/1.7 system-ui;margin:0}main{max-width:1150px;margin:auto;padding:28px}h1{font-size:28px}p{color:#bccddd}a{color:#7dd3fc}section{background:#16232f;padding:20px;border:1px solid #35495c;border-radius:10px;margin:20px 0}table{border-collapse:collapse;width:100%;font-size:14px}td,th{text-align:left;padding:10px;border-bottom:1px solid #35495c}.scroll{overflow:auto}canvas{width:100%;height:auto}#legend{display:flex;gap:14px;flex-wrap:wrap;font-size:13px}.note{border-left:4px solid #ffbb55;padding:12px 16px;background:#282419}button{padding:8px 14px;background:#294257;color:white;border:1px solid #678399;border-radius:5px;font:inherit}
</style><main><h1>桌子易引燃材料对照</h1><p>只改变桌子的热解动力学和点燃判据。椅子、几何、遮挡、传热矩阵、桌子含水率与密度都与原版相同。</p>
<p><a href="/index.html?source=gs-generalization&case=chair-table-easy">打开易引燃材料 GS 回放</a> · <a href="/index.html?source=gs-generalization&case=chair-table-spread">打开原版 GS 回放</a></p>
<div class="note">组合版本更早起火，点燃范围增大，但仍没有形成持续整桌燃烧。这是人为设定的易引燃材料假设，不代表通过 GS 识别出了真实木材。</div>
<section><h2>桌子放热</h2><canvas id="chart" width="1100" height="370" aria-label="桌子放热对照曲线"></canvas><div id="legend"></div><button id="save">保存曲线</button><div class="scroll"><table><thead><tr><th>条件</th><th>首次点燃 / 模型秒</th><th>峰值 / kW</th><th>累计点燃 / cm²</th><th>末次 >1 W / 模型秒</th></tr></thead><tbody>ROWS</tbody></table></div></section>
<section><h2>组合版本修改的参数</h2><table><tr><th>参数</th><th>原版</th><th>易引燃版本</th></tr><tr><td>热解活化能</td><td>125 kJ/mol</td><td>110 kJ/mol</td></tr><tr><td>点燃表面温度判据</td><td>570 K / 约 297℃</td><td>520 K / 约 247℃</td></tr><tr><td>点燃释放通量判据</td><td>0.00035 kg/(m²·s)</td><td>0.00020 kg/(m²·s)</td></tr><tr><td>维持表面温度判据</td><td>510 K / 约 237℃</td><td>480 K / 约 207℃</td></tr><tr><td>维持释放通量判据</td><td>0.00010 kg/(m²·s)</td><td>0.00008 kg/(m²·s)</td></tr></table>
<p>这些温度是简化燃烧模型中相互配合的判据，不是材料唯一的实测“燃点”。点燃还要求可燃气体释放和足够热输入。预指数因子仍为 1e8 s⁻¹，密度 650 kg/m³、含水率 8%、燃烧热 16 MJ/kg 与有效受热深度 15 mm 均未改变。</p></section>
<section><h2>验证与边界</h2><p>相同易引燃材料关闭跨物体传热后，桌子没有起火；在第 45 秒切断跨物体传热后，桌子很快衰减。保留自身回热、有限燃料与炭化。图表的 1 W 是采样统计阈值，不是物理熄灭判据。</p><p>低判据只应用于桌子，未全局降低椅子或其他对象的引燃阈值。组合版本以减半时间步复核。GS 外观只发生碳化，形状和透明度保持不变。烟火是重新计算的 Pyro 缓存，材料过程以 12 倍映射到气相时间，仍非气固双向 CFD。</p></section></main><script>
const data=DATA,colors=['#7dd3fc','#c6a0ff','#71d6b0','#ffb454','#f58fac','#b6c3cc'];const c=document.getElementById('chart'),g=c.getContext('2d');g.fillStyle='#101a24';g.fillRect(0,0,c.width,c.height);let max=Math.max(...data.flatMap(d=>d.curve.map(v=>v[1])))*1.1;g.font='14px system-ui';
for(let i=0;i<=4;i++){let y=325-i*70;g.strokeStyle='#344655';g.beginPath();g.moveTo(65,y);g.lineTo(1080,y);g.stroke();g.fillStyle='#c1d2e1';g.fillText((max*i/4).toFixed(1),10,y+5);g.fillText(String(i*60),65+i*1015/4-5,350)}g.fillText('桌子 kW',10,25);g.fillText('模型时间 / s',980,367);
data.forEach((d,i)=>{g.strokeStyle=colors[i];g.lineWidth=2;g.setLineDash(i===2||i===5?[5,4]:[]);g.beginPath();d.curve.forEach((v,j)=>{let x=65+v[0]/240*1015,y=325-v[1]/max*280;j?g.lineTo(x,y):g.moveTo(x,y)});g.stroke();let s=document.createElement('span');s.textContent=d.name;s.style.color=colors[i];document.getElementById('legend').append(s)});g.setLineDash([]);
document.getElementById('save').onclick=()=>{let shot=document.createElement('canvas');shot.width=1140;shot.height=635;let ctx=shot.getContext('2d');ctx.fillStyle='#101a24';ctx.fillRect(0,0,1140,635);ctx.fillStyle='#e2eaf2';ctx.font='24px system-ui';ctx.fillText('降低桌子的引燃难度 · 材料假设对照',20,36);ctx.drawImage(c,20,60);ctx.font='16px system-ui';data.forEach((d,i)=>{ctx.fillStyle=colors[i];ctx.fillText(d.name,25,460+i*25)});ctx.fillStyle='#bccddd';ctx.fillText('只改变桌子热解与点燃判据 · 模型时间 · 非实测燃烧预测',25,620);shot.toBlob(b=>{let u=URL.createObjectURL(b),a=document.createElement('a');a.href=u;a.download='chair-table-easy-comparison.png';a.click();setTimeout(()=>URL.revokeObjectURL(u),10000)})};</script></html>'''
(ROOT/'index.html').write_text(html.replace('ROWS',rows).replace('DATA',json.dumps(data,ensure_ascii=False)),encoding='utf-8')
snap=ROOT/'implementation';snap.mkdir(exist_ok=True)
for p in [*TOOLS.glob('*.py'),*TOOLS.glob('*.json'),TOOLS/'viewer.js']:shutil.copy2(p,snap/p.name)
write(ROOT/'implementation-hashes.json',{p.name:sha(p) for p in snap.iterdir() if p.is_file()})
print('EASY VERIFIED',verification,flush=True)
