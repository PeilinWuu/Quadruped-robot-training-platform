"""Audit synchronized states and summarize a predeclared input ablation."""
import json
import shutil
import numpy as np
from velocity_study import ROOT,OLD,CASES
from build_pilot import sha,write

records=[]
for case in CASES:
    seq=ROOT/'sequences'/case;m=json.loads((seq/'manifest.json').read_text())
    frames=m['frames'];assert len(frames)==76
    assert [r['step'] for r in frames]==list(range(0,301,4))
    vmin=float('inf');vmax=-float('inf')
    for r in frames:
        p=seq/f'{r["step"]:04d}.npz';assert sha(p)==r['sha256']
        with np.load(p) as z:
            assert all(np.isfinite(z[k]).all() for k in z.files)
            assert z['velocity'].shape==(128,128,128,3)
            vmin=min(vmin,float(z['velocity'].min()));vmax=max(vmax,float(z['velocity'].max()))
    with np.load(seq/'0000.npz') as z:
        assert np.all(z['velocity']==0)
        np.testing.assert_allclose(z['wood'],np.load(seq/'ignition.npy')*1.2)
    records.append(dict(case=case,frames=76,velocity_range=[vmin,vmax],hashes_pass=True))
scene=ROOT/'scene'
if not scene.exists():shutil.copytree(OLD/'dataset/scene',scene)
write(ROOT/'audit.json',dict(sequences=records,frames=304,pairs=300,
    time_interval_model=.16,scene_metadata_sha256=sha(scene/'metadata.json'),
    velocity_unit='solver lattice/model time, not meter/second'))
r=json.loads((ROOT/'experiment/results.json').read_text())
lines=['# 同步速度数据与小模型对照','',
    '四条序列全部重新计算，旧数据未覆盖。每条 76 帧，128³，间隔 4 步，即 0.16 模型时间。',
    '保存 fuel、wood、occupancy、XYZ velocity、gas_temperature_proxy。后者不加入本次网络输入。',
    '速度为格点/模型时间；非真实 m/s。附原场景几何和坐标信息，全部文件哈希与初始状态核查通过。','',
    '## 实验设定','',
    '225 对训练、75 对同场景验证；两网络参数量相同、初始化/数据/12 轮训练相同。',
    '均预测六通道并使用相同损失；控制组只屏蔽网络的速度输入。两者均保留速度残差直连。',
    '每条序列使用由点火位置决定的固定 32³ 局部块，不使用未来状态选块。',
    '该验证序列曾用于开发，不是独立测试集。误差为编码域 MAE，速度除外。','',
    '| 方法 | 有效区 fuel | 支撑区 wood | 支撑区 occupancy | 全域 fuel | 背景 fuel | 速度 MAE（格点/模型时间） |',
    '|---|---:|---:|---:|---:|---:|---:|']
for key in ['persistence','masked_velocity','velocity']:
    m=r[key] if key=='persistence' else r[key]['one_step']
    nums=m['active_mae']+[m['all_mae'][0],m['background_fuel_mae'],m['velocity_mae_lattice']]
    lines.append('| '+key+' | '+' | '.join(f'{v:.6f}' for v in nums)+' |')
lines+=['','## 局部连续递推','',
    '从验证序列的第 0、20、40、60 个保存状态开始，各自主递推 8 帧；中间不注入真实状态。',
    '下表是四个起点的全局部块 fuel MAE 均值，包含空背景。边界使用零填充，没有块外输运输入。','',
    '| 步数 | 沿用初始帧 | 屏蔽速度 | 使用速度 |','|---|---:|---:|---:|']
for h in [1,4,8]:
    a=[x for x in r['masked_velocity']['rollout'] if x['horizon']==h]
    b=[x for x in r['velocity']['rollout'] if x['horizon']==h]
    nums=[np.mean([x['persistence']['all_mae'][0] for x in a]),np.mean([x['model']['all_mae'][0] for x in a]),np.mean([x['model']['all_mae'][0] for x in b])]
    lines.append(f'| {h} | '+' | '.join(f'{v:.6f}' for v in nums)+' |')
lines+=['','完整统计、训练历史、权重位于 experiment/。权重重新加载后的预测一致性通过。',
    '这不是完整场景火焰渲染实验，也没有证明速度输入的跨场景优势。六通道局部状态仍可能缺少求解器历史与边界信息。']
(ROOT/'README.md').write_text('\n'.join(lines),encoding='utf-8')
print('\n'.join(lines))
