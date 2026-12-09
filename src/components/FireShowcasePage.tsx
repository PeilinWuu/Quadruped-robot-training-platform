import { useState } from 'react'
import './FireShowcasePage.css'

type StageScene = 'NAV01' | 'DEMO01'

interface Props {
  onOpenWorkbench: () => void
  onOpenLegacy: () => void
}

const BENCHMARKS = [
  { name: 'Cloud-C · 纯云端基线', latency: 11.48, pct: 100, tone: 'muted', payload: '多步 PNG', tokens: '—', calls: '多步易超时', misapplied: '0', note: '网络延迟导致动态火场响应迟缓' },
  { name: 'MLLM_GC · 5×高清 PNG (Max)', latency: 2.83, pct: 25, tone: 'amber', payload: '1,131 KB', tokens: '3,104', calls: '2 次 (5.66s)', misapplied: '0', note: '先右转再出门，38.90s 受控' },
  { name: 'Fire-RUA · 2×JPEG 四宫格 (Max)', latency: 1.99, pct: 17, tone: 'cyan', payload: '44.2 KB', tokens: '879', calls: '1 次 (1.99s)', misapplied: '0', note: '上传 -96%，一步出门 35.25s 受控' },
  { name: 'Fire-RUA · 2×JPEG 四宫格 (Flash)', latency: 1.40, pct: 12, tone: 'emerald', payload: '44.2 KB', tokens: '877', calls: '1 次 (1.40s)', misapplied: '0', note: '延迟 -75%，0.21m 定位，34.55s 受控' },
]

export function FireShowcasePage({ onOpenWorkbench, onOpenLegacy }: Props) {
  const [scene, setScene] = useState<StageScene>('NAV01')
  const [stageLoaded, setStageLoaded] = useState(false)

  const iframeSrc = scene === 'NAV01'
    ? '/tools/fire-episode/demo.html?scene=NAV01&showcase=1'
    : '/tools/fire-episode/demo.html?showcase=1'

  const selectScene = (next: StageScene) => {
    if (next !== scene) {
      setStageLoaded(false)
      setScene(next)
    }
    document.getElementById('stage')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <div className="showcase-root">
      <header className="sc-nav">
        <div className="sc-nav-inner">
          <div className="sc-brand">
            <span className="sc-brand-dot" />
            <strong>FIRE-RUA</strong>
            <span className="sc-brand-sub">Embodied Fire Response</span>
          </div>
          <nav className="sc-links" aria-label="页面导航">
            <a href="#stage">01 / 交互影院</a>
            <a href="#storylines">02 / 故事线</a>
            <a href="#architecture">03 / 分层架构</a>
            <a href="#benchmarks">04 / 实验基准</a>
          </nav>
          <div className="sc-nav-actions">
            <button className="sc-btn sc-btn-accent" onClick={onOpenWorkbench}>科研工作台</button>
            <button className="sc-btn sc-btn-ghost" onClick={onOpenLegacy}>旧版 GS</button>
          </div>
        </div>
      </header>

      <section className="sc-hero">
        <div className="sc-hero-glow" aria-hidden="true" />
        <div className="sc-container">
          <div className="sc-eyebrow">UNITREE GO2 · ZERO PRIOR MAP · HOUDINI PYRO · REAL-TIME RUA</div>
          <h1>无先验地图的具身消防自主响应系统</h1>
          <p className="sc-subtitle">
            融合固定监控全画面 RGB 哨兵、精简四宫格 MLLM 自主跨房间探索，与机载 RGB-D 在线建图及毫秒级冻结 GC-GRU 连续灭火闭环。
          </p>
          <div className="sc-hero-cta">
            <a className="sc-btn sc-btn-fire" href="#stage">▶ 观看实时 3D 交互演示</a>
            <button className="sc-btn sc-btn-outline" onClick={onOpenWorkbench}>打开完整调试与审计工作台</button>
          </div>
          <div className="sc-kpi-grid">
            <div className="sc-kpi">
              <span className="sc-kpi-num">1 次</span>
              <span className="sc-kpi-label">NAV01 跨房间云端调用</span>
              <span className="sc-kpi-sub">火源入图后彻底脱离云端</span>
            </div>
            <div className="sc-kpi">
              <span className="sc-kpi-num">1.40 s</span>
              <span className="sc-kpi-label">单次 MLLM 响应延迟</span>
              <span className="sc-kpi-sub">2×JPEG 四宫格 · 44.2 KB</span>
            </div>
            <div className="sc-kpi">
              <span className="sc-kpi-num">0.5 ms</span>
              <span className="sc-kpi-label">本地 GC-GRU 闭环决策</span>
              <span className="sc-kpi-sub">零重训跨目标泛化控制</span>
            </div>
            <div className="sc-kpi">
              <span className="sc-kpi-num">0 / 0</span>
              <span className="sc-kpi-label">误用资源 / 回放误差</span>
              <span className="sc-kpi-sub">147/147 自动化测试通过</span>
            </div>
          </div>
        </div>
      </section>

      <section id="stage" className="sc-section">
        <div className="sc-container">
          <div className="sc-section-head">
            <div>
              <span className="sc-index">01 / LIVE INTERACTIVE CINEMA</span>
              <h2>实时 3D 交互舞台与自动电影运镜</h2>
            </div>
            <div className="sc-stage-tabs" role="tablist">
              <button
                role="tab"
                aria-selected={scene === 'NAV01'}
                className={scene === 'NAV01' ? 'active' : ''}
                onClick={() => selectScene('NAV01')}
              >
                NAV01 · 无先验地图跨房间搜救
              </button>
              <button
                role="tab"
                aria-selected={scene === 'DEMO01'}
                className={scene === 'DEMO01' ? 'active' : ''}
                onClick={() => selectScene('DEMO01')}
              >
                DEMO01 · 客厅沙发起火直击
              </button>
            </div>
          </div>

          <div className="sc-stage-frame">
            {!stageLoaded && <div className="sc-stage-loader">正在载入 3D 实景、Houdini 体积火焰与 Go2 模型…</div>}
            <iframe
              key={scene}
              title="FIRE-RUA 实时 3D 影院展示"
              src={iframeSrc}
              onLoad={() => setStageLoaded(true)}
            />
          </div>
          <p className="sc-stage-note">
            提示：演示默认开启 5 镜电影自动运镜（全景建立 → 起火特写 → 跨房间跟拍 → 45° 英雄喷射 → 复核收尾）；随时拖动鼠标可切入 360° 自由环视，点右上角「🎬 运镜」可随时恢复自动导演。
          </p>
        </div>
      </section>

      <section id="storylines" className="sc-section sc-section-alt">
        <div className="sc-container">
          <div className="sc-section-head">
            <div>
              <span className="sc-index">02 / STORYLINES</span>
              <h2>多场景应急故事线</h2>
            </div>
          </div>

          <div className="sc-story-grid">
            <article className="sc-story-card sc-story-live">
              <div className="sc-story-top">
                <span className="sc-tag sc-tag-live">LIVE · 已实测通过</span>
                <span className="sc-story-code">STORY 01</span>
              </div>
              <h3>公寓跨房间无图搜救（NAV01）</h3>
              <p>
                Go2 初始位于厨房且零全局地图。客厅固定 RGB 监控 6s 发现沙发起火后，MLLM 仅凭精简四宫格自主推理走出厨房门洞；机载热像 + 深度以 0.21m 误差将火源写入在线地图，自动脱离云端并由本地连续喷射扑灭。
              </p>
              <ul className="sc-story-meta">
                <li>预建地图请求：<strong>0 次</strong></li>
                <li>云端导航耗时：<strong>1.40 s</strong>（1 次调用）</li>
                <li>仿真总耗时：<strong>34.55 s</strong> · 误用 0</li>
              </ul>
              <button className="sc-btn sc-btn-outline" onClick={() => selectScene('NAV01')}>在上方舞台加载 NAV01</button>
            </article>

            <article className="sc-story-card sc-story-live">
              <div className="sc-story-top">
                <span className="sc-tag sc-tag-cyan">LIVE · 已实测通过</span>
                <span className="sc-story-code">STORY 02</span>
              </div>
              <h3>未登记火源视觉反投影直击（DEMO01）</h3>
              <p>
                火源位于客厅沙发座垫且不登记在语义目标清单中。全画面哨兵提前唤醒指挥官，火焰根部前景深度反投影误差仅 0.11m，Go2 对角小跑直达沙发前，以背部预烘焙 3D 雾柱连续压制并完成公开热像复核。
              </p>
              <ul className="sc-story-meta">
                <li>视觉反投影误差：<strong>0.108 m</strong></li>
                <li>火焰/喷雾缓存：<strong>Houdini 22 Pyro</strong></li>
                <li>回放最大误差：<strong>0</strong>（确定性审计）</li>
              </ul>
              <button className="sc-btn sc-btn-outline" onClick={() => selectScene('DEMO01')}>在上方舞台加载 DEMO01</button>
            </article>

            <article className="sc-story-card sc-story-next">
              <div className="sc-story-top">
                <span className="sc-tag sc-tag-next">STAGE B · 规划构建中</span>
                <span className="sc-story-code">STORY 03</span>
              </div>
              <h3>工业实验室人员搜救与灭火（LAB01）</h3>
              <p>
                高精度 PBR 实验室/工业车间场景中同时存在「起火实验台」与「37°C 倒地被困人员」。MLLM 融合 RGB 与热像语义严格区分人员与火源——标记救援坐标且严禁误喷人员，同时优先扑灭阻断通道的明火。
              </p>
              <ul className="sc-story-meta">
                <li>多目标约束：<strong>0 误伤人员 + 开辟通道</strong></li>
                <li>场景资产：<strong>高精度 PBR 工业实验台/货架</strong></li>
                <li>决策价值：<strong>不可替代的高层语义权衡</strong></li>
              </ul>
              <span className="sc-coming">下一阶段（阶段 B）即将上线</span>
            </article>
          </div>
        </div>
      </section>

      <section id="architecture" className="sc-section">
        <div className="sc-container">
          <div className="sc-section-head">
            <div>
              <span className="sc-index">03 / SYSTEM ARCHITECTURE</span>
              <h2>快慢双通道分层 Fire-RUA 架构</h2>
            </div>
          </div>

          <div className="sc-arch-grid">
            <div className="sc-arch-card">
              <div className="sc-arch-tier">TIER 0 · &lt; 5 ms</div>
              <h3>全画面固定 RGB 哨兵</h3>
              <p>不依赖热像监控，每 2 秒扫描固定摄像头全画面暖色变化；异常出现即提前唤醒上层，比固定 12 秒窗口平均省去 6 秒响应延迟。</p>
            </div>
            <div className="sc-arch-card sc-arch-highlight">
              <div className="sc-arch-tier">TIER 1 · 1.40 s · Event-Driven</div>
              <h3>精简四宫格 MLLM + 异常恢复</h3>
              <p>借鉴 SuperNav / Fast-RUA，将四路机载视图拼为 44 KB 2×JPEG，仅在告警、到达检查点或遇阻时触发；火源入图但缺作业点时自动兜底绕障。</p>
            </div>
            <div className="sc-arch-card">
              <div className="sc-arch-tier">TIER 2 · 0.5 ms · 0 Cloud Calls</div>
              <h3>在线 RGB-D 建图 + 冻结 GC-GRU</h3>
              <p>机载深度实时建图（0 先验地图）、热像+RGB 融合锁定火源 3D 位置后自动脱离云端，由目标条件化冻结 GC-GRU 连续喷射并经公开证据复核结案。</p>
            </div>
          </div>
        </div>
      </section>

      <section id="benchmarks" className="sc-section sc-section-alt">
        <div className="sc-container">
          <div className="sc-section-head">
            <div>
              <span className="sc-index">04 / EMPIRICAL BENCHMARKS</span>
              <h2>延迟、带宽与安全性实测对照</h2>
            </div>
            <button className="sc-btn sc-btn-outline" onClick={onOpenWorkbench}>查看完整逐帧审计日志 →</button>
          </div>

          <div className="sc-bench-bars">
            {BENCHMARKS.map((row) => (
              <div className="sc-bar-row" key={row.name}>
                <div className="sc-bar-label">
                  <strong>{row.name}</strong>
                  <span>{row.note}</span>
                </div>
                <div className="sc-bar-track">
                  <div className={`sc-bar-fill sc-tone-${row.tone}`} style={{ width: `${row.pct}%` }} />
                </div>
                <div className="sc-bar-val">{row.latency.toFixed(2)} s</div>
              </div>
            ))}
          </div>

          <div className="sc-table-wrap">
            <table className="sc-table">
              <thead>
                <tr>
                  <th>方案配置</th>
                  <th>单次延迟</th>
                  <th>图像上传体积</th>
                  <th>单次 Token</th>
                  <th>NAV01 云端调用</th>
                  <th>误用资源</th>
                </tr>
              </thead>
              <tbody>
                {BENCHMARKS.map((row) => (
                  <tr key={row.name}>
                    <td><strong>{row.name}</strong></td>
                    <td className="mono">{row.latency.toFixed(2)} s</td>
                    <td className="mono">{row.payload}</td>
                    <td className="mono">{row.tokens}</td>
                    <td className="mono">{row.calls}</td>
                    <td className="mono ok">{row.misapplied}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <footer className="sc-footer">
        <div className="sc-container sc-footer-inner">
          <span>FIRE-RUA · 四足机器人自主应急消防研究平台（仿真深度与位姿 · 零全局先验地图 · 零隐藏真值）</span>
          <button className="sc-btn sc-btn-ghost" onClick={onOpenWorkbench}>切换科研工作台</button>
        </div>
      </footer>
    </div>
  )
}
