import { useState } from 'react'
import { FireRuaHeroTitle } from './FireRuaHeroTitle'
import './FireShowcasePage.css'

type ShowcaseLang = 'en' | 'zh'
type StageScene = 'NAV01' | 'NAV02' | 'DEMO01'

interface Props {
  onOpenWorkbench: () => void
  onOpenLegacy: () => void
}

interface BenchmarkRow {
  methodEn: string
  methodZh: string
  calls: string
  latency: string
  extinguish: string
  misapplied: string
  replayErr: string
  ours?: boolean
}

const BENCHMARK_ROWS: BenchmarkRow[] = [
  {
    methodEn: 'Cloud-C Baseline (Multi-Step PNG)',
    methodZh: 'Cloud-C 纯云端基线（多步 PNG）',
    calls: 'Multi',
    latency: '11.48 s',
    extinguish: '—',
    misapplied: '0.00',
    replayErr: '0.00',
  },
  {
    methodEn: 'MLLM_GC (5× HD PNG · Qwen3.8-Max)',
    methodZh: 'MLLM_GC 传统多图（5×PNG · Max）',
    calls: '2',
    latency: '2.83 s',
    extinguish: '38.90 s',
    misapplied: '0.00',
    replayErr: '0.00',
  },
  {
    methodEn: 'Fire-RUA Compact (2× JPEG · Qwen3.8-Max)',
    methodZh: 'Fire-RUA 紧凑拼图（2×JPEG · Max）',
    calls: '1',
    latency: '1.99 s',
    extinguish: '35.25 s',
    misapplied: '0.00',
    replayErr: '0.00',
  },
  {
    methodEn: 'Fire-RUA Multi-Turn + Frontier (Qwen3.8-Flash · Ours)',
    methodZh: 'Fire-RUA 多轮工具调用 + 前沿引导（Flash · 本文）',
    calls: '1',
    latency: '1.73 s',
    extinguish: '30.00 s',
    misapplied: '0.00',
    replayErr: '0.00',
    ours: true,
  },
]

const BIBTEX = `@article{firerua2026,
  title   = {Fire-RUA: Map-Free Embodied Quadruped Firefighting via Multi-Turn MLLM Tool-Calling and Local Suppression},
  author  = {Quadruped Robot Research Group},
  year    = {2026},
  note    = {Interactive 3D Benchmark & Embodied Fire Response System}
}`

const COPY = {
  en: {
    navLinks: [
      { href: '#live-demo', label: 'Live Demo' },
      { href: '#scenarios', label: 'Scenarios' },
      { href: '#architecture', label: 'Architecture' },
      { href: '#results', label: 'Results' },
      { href: '#citation', label: 'Citation' },
    ],
    workbenchBtn: 'Workbench',
    legacyBtn: 'Legacy GS',
    eyebrow: 'EMBODIED FIREFIGHTING · ZERO-PRIOR-MAP NAVIGATION',
    subtitleLead: 'A Real-Time Embodied Firefighting System',
    subtitleHighlightA: 'Without Prior Maps',
    subtitleMid: 'across',
    subtitleHighlightB: 'Unseen Indoor Scenes',
    abstract:
      'Combining continuous fixed-RGB sentinel monitoring, multi-turn MLLM tool-calling with frontier-aware online RGB-D mapping, and a frozen goal-conditioned GRU controller for deterministic, zero-misapplication suppression.',
    pillDemo: 'Interactive 3D',
    pillWorkbench: 'Research Workbench',
    pillMethod: 'Architecture',
    pillBench: 'Benchmarks',
    stageCaptionNav: 'NAV01 · Cross-Room Sofa Fire (Zero Prior Map)',
    stageCaptionDemo: 'DEMO01 · Unregistered Living-Room Fire',
    stageStatus: 'LIVE INTERACTIVE · 60 FPS',
    stageLoading: 'Loading PlayCanvas 3D scene, Houdini Pyro volume, and Unitree Go2…',
    stageNote:
      'Default 5-shot autonomous cinematic director is active (Establishing → Ignition → Cross-Room Chase → 45° Hero Suppress → Clearance). Drag anywhere on the canvas to orbit freely.',
    metrics: [
      { value: '1.73 s', label: 'Single-Call Cloud Latency', sub: 'Qwen3.8-Flash · Frontier RUA' },
      { value: '30.0 s', label: 'Cross-Room Extinguish', sub: 'NAV01 Verified Controlled' },
      { value: '0.00', label: 'Misapplied & Replay Error', sub: '154 / 154 Automated Tests' },
      { value: '0', label: 'Prior Global Maps', sub: 'Pure Online RGB-D Mapping' },
    ],
    scenariosEyebrow: 'BENCHMARK ENVIRONMENTS',
    scenariosTitle: 'Evaluation Scenarios',
    scenariosSub:
      'Zero-shot cross-room fire response from residential apartments to upcoming multi-hazard industrial rescue.',
    scenarios: [
      {
        code: 'SCENARIO 01',
        badge: 'LIVE INTERACTIVE',
        badgeTone: 'live',
        title: '01 / Cross-Room Apartment Fire (NAV01)',
        desc: 'Unitree Go2 spawns blind in the kitchen with zero global map. Fixed RGB sentinel triggers at 6s; multi-turn Fire-RUA selects the doorway frontier in 1 cloud call, maps the sofa fire via onboard RGB-D + thermal, and hands off to local GC-GRU for 30.0s suppression.',
        meta: ['Prior map: 0', 'Cloud calls: 1 (1.73 s)', 'Result: 30.0 s Controlled'],
        action: 'Load NAV01 in Stage',
        scene: 'NAV01' as StageScene,
      },
      {
        code: 'SCENARIO 02',
        badge: 'LIVE INTERACTIVE',
        badgeTone: 'live',
        title: '02 / Unregistered Sofa Fire Strike (DEMO01)',
        desc: 'Unregistered sofa ignition with full-frame RGB sentinel wake-up. Plume-support depth back-projection localizes the unseen fire anchor within 0.108 m error, driving natural diagonal-trot approach and continuous Houdini 3D mist suppression.',
        meta: ['Localization err: 0.108 m', 'Pyro cache: Houdini 22', 'Replay error: 0.00'],
        action: 'Load DEMO01 in Stage',
        scene: 'DEMO01' as StageScene,
      },
      {
        code: 'SCENARIO 03',
        badge: 'STAGE B · UPCOMING',
        badgeTone: 'upcoming',
        title: '03 / Modern Apartment & Lab Search-Rescue',
        desc: 'Upgrading to object-surface-driven combustion in a high-detail Modern Apartment (NAV02) and an Industrial Lab (LAB01) with coexisting 37°C trapped survivors—using inspect_3d_point and mark_survivor to enforce strict no-spray safety zones.',
        meta: ['Tools: inspect_3d_point + mark_survivor', 'Surface char + spread', 'Zero-harm triage'],
        action: null,
        scene: null,
      },
    ],
    archEyebrow: 'SYSTEM PIPELINE',
    archTitle: 'Three-Tier Fire-RUA Architecture',
    archSub: 'Decoupling high-level semantic exploration from millisecond-rate local suppression with full fallback.',
    tiers: [
      {
        tag: 'TIER 0 · < 5 MS · LOCAL',
        title: 'Fixed RGB Sentinel',
        desc: 'Monitors full-frame warm-color changes on standard RGB room cameras every 2s without requiring thermal CCTV—waking the reasoning tier as soon as ignition emerges.',
      },
      {
        tag: 'TIER 1 · 1.73 S · MULTI-TURN',
        title: 'Fire-RUA Tool-Calling Agent',
        desc: 'True multi-turn MLLM loop with 7 orthogonal tools (navigate_to_pixel, turn_in_place, inspect_3d_point, mark_survivor, engage_local_suppression, finish_mission), zoomed online map trail, and frontier clearance cues.',
      },
      {
        tag: 'TIER 2 · 0.5 MS · 0 CLOUD CALLS',
        title: 'Online RGB-D Map & Frozen GC-GRU',
        desc: 'Builds an incremental local occupancy grid from onboard depth scans. Once fire is grounded via RGB + thermal, a frozen goal-conditioned GRU executes continuous spray and public thermal clearance.',
      },
    ],
    traceHeader: 'VERIFIED EPISODE TRACE · NAV01 (QWEN3.8-FLASH)',
    traceSteps: [
      {
        step: 'STEP 01 · t = 6.05 s',
        code: 'navigate_to_pixel(view="right", point=[0.75, 0.60])',
        result: '1 cloud call · exited kitchen doorway',
      },
      {
        step: 'STEP 02 · t = 9.00 s',
        code: 'online_map.ground_fire(rgb + thermal + depth)',
        result: 'visual_target_1 mapped · handoff to GC-GRU',
      },
      {
        step: 'STEP 03 · t = 30.00 s',
        code: 'gc_gru.continuous_suppress() → review_clearance()',
        result: 'CONTROLLED · 0 misapplied · 0 replay error',
      },
    ],
    resultsEyebrow: 'QUANTITATIVE EVALUATION',
    resultsTitle: 'Cross-Room Suppression Benchmarks',
    resultsNote: 'Measured on real cloud API runs with deterministic Chromium replay verification.',
    tableHeaders: ['Method', 'Cloud Calls', 'Avg Latency', 'Extinguish Time', 'Misapplied', 'Replay Err'],
    citationTitle: 'Citation',
    copyBibtex: 'Copy BibTeX',
    copiedBibtex: 'Copied',
    footerAttr: '3D Assets: Unitree Go2 Menagerie · Modern Apartment by Visthétique (CC-BY 4.0) · Fire-RUA Research Project',
  },
  zh: {
    navLinks: [
      { href: '#live-demo', label: '实时演示' },
      { href: '#scenarios', label: '评测场景' },
      { href: '#architecture', label: '系统架构' },
      { href: '#results', label: '实测对照' },
      { href: '#citation', label: '引用' },
    ],
    workbenchBtn: '科研工作台',
    legacyBtn: '旧版 GS',
    eyebrow: '具身智能消防 · 零先验地图自主探索与灭火',
    subtitleLead: '面向未知室内火场的实时具身自主灭火系统',
    subtitleHighlightA: '零先验全局地图',
    subtitleMid: '与',
    subtitleHighlightB: '多轮工具调用闭环',
    abstract:
      '融合固定监控全画面 RGB 本地哨兵、具备在线前沿感知的多轮 Fire-RUA 工具调用大脑，以及机载 RGB-D 在线建图与毫秒级冻结 GC-GRU 连续灭火控制，实现零误用、可确定性回放的跨房间应急处置。',
    pillDemo: '实时 3D 演示',
    pillWorkbench: '打开科研工作台',
    pillMethod: '三层架构',
    pillBench: '实测数据',
    stageCaptionNav: 'NAV01 · 零先验地图跨房间沙发起火',
    stageCaptionDemo: 'DEMO01 · 客厅未登记火源直击',
    stageStatus: '实时交互 · 60 FPS',
    stageLoading: '正在加载 PlayCanvas 3D 场景、Houdini 体积火焰与 Unitree Go2…',
    stageNote:
      '默认开启 5 镜自动电影运镜（全景建立 → 起火特写 → 跨房间跟拍 → 45° 英雄喷射 → 复核收尾）；随时拖动画面可切入 360° 自由环视。',
    metrics: [
      { value: '1.73 s', label: '单次云端决策延迟', sub: 'Qwen3.8-Flash · 多轮前沿 RUA' },
      { value: '30.0 s', label: '跨房间灭火复核总耗时', sub: 'NAV01 真实闭环验证通过' },
      { value: '0.00', label: '误用资源 / 原子回放误差', sub: '154 / 154 自动化校验全过' },
      { value: '0', label: '先验全局地图依赖', sub: '纯机载 RGB-D 在线增量建图' },
    ],
    scenariosEyebrow: 'BENCHMARK ENVIRONMENTS · 评测环境',
    scenariosTitle: '多场景应急故事线',
    scenariosSub: '覆盖家庭跨房间零图搜救与即将上线的现代精装公寓/工业实验室多目标搜救。',
    scenarios: [
      {
        code: 'SCENARIO 01',
        badge: 'LIVE · 已实测通过',
        badgeTone: 'live',
        title: '01 / 公寓跨房间零图灭火（NAV01）',
        desc: 'Go2 出生在厨房盲区且无任何预建地图。固定 RGB 监控 6 秒触发告警，多轮 Fire-RUA 结合四向深度前沿仅用 1 次云端调用穿过门洞，机载传感器将火源写入在线地图后交由本地 GC-GRU 于 30.0 秒完成灭火与复核。',
        meta: ['先验地图：0', '云端调用：1 次（1.73 s）', '结案：30.0 s 受控'],
        action: '在上方舞台加载 NAV01',
        scene: 'NAV01' as StageScene,
      },
      {
        code: 'SCENARIO 02',
        badge: 'LIVE · 已实测通过',
        badgeTone: 'live',
        title: '02 / 未登记沙发火源直击（DEMO01）',
        desc: '火源位于未预先登记的沙发坐垫。全画面 RGB 哨兵提前唤醒指挥官，火焰前景深度反投影定位误差仅 0.108 m，Go2 对角小跑抵达作业点，背部预烘焙 3D 灭火喷流连续压制并通过公开热像复核。',
        meta: ['反投影误差：0.108 m', '火焰缓存：Houdini 22', '回放误差：0.00'],
        action: '在上方舞台加载 DEMO01',
        scene: 'DEMO01' as StageScene,
      },
      {
        code: 'SCENARIO 03',
        badge: 'STAGE B · 构建中',
        badgeTone: 'upcoming',
        title: '03 / 现代精装公寓与工业实验室搜救',
        desc: '升级为高精度现代公寓（NAV02）物体表面驱动燃烧与碳化蔓延，并拓展工业实验室（LAB01）“37°C 受困人员 + 工业明火”共存场景——通过 inspect_3d_point 与 mark_survivor 划定禁喷区保护人员同时扑灭火源。',
        meta: ['工具：3D 测温 + 人员禁喷标记', '物体表面蔓延与真实碳化', '零误伤语义权衡'],
        action: null,
        scene: null,
      },
    ],
    archEyebrow: 'SYSTEM PIPELINE · 分层架构',
    archTitle: '三层快慢协同 Fire-RUA 架构',
    archSub: '将高层多轮语义探索与毫秒级本地连续灭火解耦，遇阻自动交还高层排障。',
    tiers: [
      {
        tag: 'TIER 0 · < 5 MS · 本地常驻',
        title: '全画面固定 RGB 哨兵',
        desc: '不假设房间监控具备热成像，每 2 秒扫描普通 RGB 固定监控全画面暖色变化，异常出现即刻唤醒高层决策，避免死等固定观察窗口。',
      },
      {
        tag: 'TIER 1 · 1.73 S · 多轮工具调用',
        title: 'Fire-RUA 多轮语义代理',
        desc: '保留真实多轮对话上下文与 7 个正交工具（地板导航、原地转向、3D 测温测距、标记受困人员、移交本地灭火等），结合局部放大轨迹图与未探索前沿摘要彻底杜绝死循环。',
      },
      {
        tag: 'TIER 2 · 0.5 MS · 0 云端调用',
        title: '在线 RGB-D 建图与冻结 GC-GRU',
        desc: '机载深度相机实时增量建图；RGB 与热像融合定位火源后自动脱离云端，由零重训冻结 GC-GRU 执行连续灭火并经公开热像证据护栏复核结案。',
      },
    ],
    traceHeader: '真实闭环推理轨迹 · NAV01（QWEN3.8-FLASH）',
    traceSteps: [
      {
        step: 'STEP 01 · t = 6.05 s',
        code: 'navigate_to_pixel(view="right", point=[0.75, 0.60])',
        result: '1 次云端调用 · 一步穿出厨房门洞',
      },
      {
        step: 'STEP 02 · t = 9.00 s',
        code: 'online_map.ground_fire(rgb + thermal + depth)',
        result: '火源写入在线地图 · 自动移交本地 GC-GRU',
      },
      {
        step: 'STEP 03 · t = 30.00 s',
        code: 'gc_gru.continuous_suppress() → review_clearance()',
        result: '受控结案 · 误用资源 0 · 原子回放误差 0',
      },
    ],
    resultsEyebrow: 'QUANTITATIVE EVALUATION · 实测基准',
    resultsTitle: '跨房间灭火闭环实测对照',
    resultsNote: '所有数据均来自真实云端 API 运行日志与 Chromium 确定性回放校验。',
    tableHeaders: ['方案', '云端调用', '平均单次延迟', '灭火总耗时', '误用资源', '回放误差'],
    citationTitle: '学术引用',
    copyBibtex: '复制 BibTeX',
    copiedBibtex: '已复制',
    footerAttr: '3D 资产：Unitree Go2 Menagerie · Modern Apartment by Visthétique (CC-BY 4.0) · Fire-RUA 研究项目',
  },
} as const

export function FireShowcasePage({ onOpenWorkbench, onOpenLegacy }: Props) {
  const [lang, setLang] = useState<ShowcaseLang>('zh')
  const [scene, setScene] = useState<StageScene>('NAV01')
  const [stageLoaded, setStageLoaded] = useState(false)
  const [copied, setCopied] = useState(false)

  const t = COPY[lang]
  const iframeSrc =
    scene !== 'DEMO01'
      ? `/tools/fire-episode/demo.html?scene=${scene}&showcase=1`
      : '/tools/fire-episode/demo.html?showcase=1'

  const selectScene = (next: StageScene) => {
    if (next !== scene) {
      setStageLoaded(false)
      setScene(next)
    }
    document.getElementById('live-demo')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const handleCopyBibtex = () => {
    navigator.clipboard?.writeText(BIBTEX).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    }).catch(() => {})
  }

  return (
    <div className="fr-page">
      {/* Centered Floating Pill Navbar (Stitch Swiss style) */}
      <header className="fr-topbar">
        <div className="fr-topbar-pill">
          <a className="fr-brand-link" href="#top">
            Fire-RUA
          </a>

          <nav className="fr-nav-links" aria-label="Primary navigation">
            {t.navLinks.map((item) => (
              <a key={item.href} href={item.href}>
                {item.label}
              </a>
            ))}
          </nav>

          <span className="fr-nav-sep" aria-hidden="true" />

          <button
            type="button"
            className="fr-lang-toggle"
            onClick={() => setLang((prev) => (prev === 'zh' ? 'en' : 'zh'))}
            aria-label="Toggle language"
          >
            <span className={lang === 'zh' ? 'active' : ''}>中</span>
            <span className="fr-lang-sep">/</span>
            <span className={lang === 'en' ? 'active' : ''}>EN</span>
          </button>

          <button type="button" className="fr-btn fr-btn-ghost" onClick={onOpenLegacy}>
            {t.legacyBtn}
          </button>

          <button type="button" className="fr-btn fr-btn-ink" onClick={onOpenWorkbench}>
            {t.workbenchBtn} →
          </button>
        </div>
      </header>

      {/* Editorial Hero with Stitch Swiss CAD Animated Wordmark */}
      <section id="top" className="fr-hero">
        <div className="fr-container fr-hero-inner">
          <p className="fr-eyebrow-text">{t.eyebrow}</p>

          <FireRuaHeroTitle />

          <p className="fr-hero-tagline">
            {t.subtitleLead}{' '}
            <mark className="fr-mark">{t.subtitleHighlightA}</mark>{' '}
            {t.subtitleMid}{' '}
            <mark className="fr-mark">{t.subtitleHighlightB}</mark>
          </p>

          <p className="fr-hero-abstract">{t.abstract}</p>

          <div className="fr-hero-pills">
            <a className="fr-pill-btn fr-pill-btn-ink" href="#live-demo">
              ▶ {t.pillDemo}
            </a>
            <button type="button" className="fr-pill-btn" onClick={onOpenWorkbench}>
              {t.pillWorkbench}
            </button>
            <a className="fr-pill-btn" href="#architecture">
              {t.pillMethod}
            </a>
            <a className="fr-pill-btn" href="#results">
              {t.pillBench}
            </a>
          </div>
        </div>
      </section>

      {/* 16:9 Cinema Hero Stage */}
      <section id="live-demo" className="fr-stage-section">
        <div className="fr-container">
          <div className="fr-stage-card">
            <div className="fr-stage-viewport">
              {!stageLoaded && <div className="fr-stage-loader">{t.stageLoading}</div>}
              <iframe
                key={scene}
                title="Fire-RUA Live 3D Interactive Stage"
                src={iframeSrc}
                onLoad={() => setStageLoaded(true)}
              />
            </div>

            <div className="fr-stage-bar">
              <div className="fr-stage-meta">
                <span className="fr-live-dot" />
                <span className="fr-stage-title">
                  {scene === 'NAV02' ? (lang === 'en' ? 'NAV02 · Modern Apartment' : 'NAV02 · 现代精装公寓跨房灭火') : scene === 'NAV01' ? t.stageCaptionNav : t.stageCaptionDemo}
                </span>
                <span className="fr-stage-divider">|</span>
                <span className="fr-stage-badge">{t.stageStatus}</span>
              </div>

              <div className="fr-stage-controls" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={scene === 'NAV01'}
                  className={`fr-seg-btn${scene === 'NAV01' ? ' active' : ''}`}
                  onClick={() => selectScene('NAV01')}
                >
                  NAV01
                </button>
                <button type="button" role="tab" aria-selected={scene === 'NAV02'}
                  className={`fr-seg-btn${scene === 'NAV02' ? ' active' : ''}`}
                  onClick={() => selectScene('NAV02')}>NAV02</button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={scene === 'DEMO01'}
                  className={`fr-seg-btn${scene === 'DEMO01' ? ' active' : ''}`}
                  onClick={() => selectScene('DEMO01')}
                >
                  DEMO01
                </button>
                <button type="button" className="fr-seg-btn" onClick={onOpenWorkbench}>
                  {t.workbenchBtn} ↗
                </button>
              </div>
            </div>
          </div>
          <p className="fr-stage-note">{t.stageNote}</p>
        </div>
      </section>

      {/* Four-Column Typographic Metrics Strip */}
      <section className="fr-metrics-section">
        <div className="fr-container">
          <div className="fr-metrics-grid">
            {t.metrics.map((m) => (
              <div className="fr-metric-cell" key={m.label}>
                <div className="fr-metric-val">{m.value}</div>
                <div className="fr-metric-label">{m.label}</div>
                <div className="fr-metric-sub">{m.sub}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Evaluation Scenarios */}
      <section id="scenarios" className="fr-section">
        <div className="fr-container">
          <div className="fr-sec-head">
            <div>
              <div className="fr-sec-eyebrow">{t.scenariosEyebrow}</div>
              <h2 className="fr-sec-title">{t.scenariosTitle}</h2>
            </div>
            <p className="fr-sec-sub">{t.scenariosSub}</p>
          </div>

          <div className="fr-scenarios-grid">
            {t.scenarios.map((card) => (
              <article
                className={`fr-scenario-card${card.badgeTone === 'upcoming' ? ' is-upcoming' : ''}`}
                key={card.code}
              >
                <div className="fr-scenario-top">
                  <span className="fr-mono-label">{card.code}</span>
                  <span className={`fr-status-tag fr-status-${card.badgeTone}`}>
                    {card.badgeTone === 'live' && <span className="fr-live-dot" />}
                    {card.badge}
                  </span>
                </div>
                <h3>{card.title}</h3>
                <p>{card.desc}</p>
                <ul className="fr-scenario-meta">
                  {card.meta.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
                {card.action && card.scene && (
                  <button
                    type="button"
                    className="fr-pill-btn fr-scenario-btn"
                    onClick={() => selectScene(card.scene)}
                  >
                    {card.action} ↑
                  </button>
                )}
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* Three-Tier Architecture + Real Reasoning Trace */}
      <section id="architecture" className="fr-section fr-section-rule">
        <div className="fr-container">
          <div className="fr-sec-head">
            <div>
              <div className="fr-sec-eyebrow">{t.archEyebrow}</div>
              <h2 className="fr-sec-title">{t.archTitle}</h2>
            </div>
            <p className="fr-sec-sub">{t.archSub}</p>
          </div>

          <div className="fr-tiers-grid">
            {t.tiers.map((tier, idx) => (
              <div className={`fr-tier-card${idx === 1 ? ' is-featured' : ''}`} key={tier.tag}>
                <div className="fr-tier-tag">{tier.tag}</div>
                <h3>{tier.title}</h3>
                <p>{tier.desc}</p>
              </div>
            ))}
          </div>

          <div className="fr-trace-box">
            <div className="fr-trace-head">{t.traceHeader}</div>
            <div className="fr-trace-grid">
              {t.traceSteps.map((st, idx) => (
                <div className={`fr-trace-item${idx === 0 ? ' is-alert' : idx === 2 ? ' is-done' : ''}`} key={st.step}>
                  <div className="fr-trace-step">{st.step}</div>
                  <code className="fr-trace-code">{st.code}</code>
                  <div className="fr-trace-res">{st.result}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* LaTeX Booktabs Quantitative Benchmark Table */}
      <section id="results" className="fr-section fr-section-rule">
        <div className="fr-container">
          <div className="fr-sec-head">
            <div>
              <div className="fr-sec-eyebrow">{t.resultsEyebrow}</div>
              <h2 className="fr-sec-title">{t.resultsTitle}</h2>
            </div>
            <p className="fr-sec-sub">{t.resultsNote}</p>
          </div>

          <div className="fr-table-wrap">
            <table className="fr-booktabs">
              <thead>
                <tr>
                  {t.tableHeaders.map((h, i) => (
                    <th key={h} className={i > 0 ? 'num' : ''}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {BENCHMARK_ROWS.map((row) => (
                  <tr key={row.methodEn} className={row.ours ? 'is-ours' : ''}>
                    <td>{lang === 'en' ? row.methodEn : row.methodZh}</td>
                    <td className="num">{row.calls}</td>
                    <td className="num">{row.latency}</td>
                    <td className="num">{row.extinguish}</td>
                    <td className="num">{row.misapplied}</td>
                    <td className="num">{row.replayErr}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* Minimal Academic Citation & Footer */}
      <footer id="citation" className="fr-footer">
        <div className="fr-container">
          <div className="fr-citation-head">
            <h3>{t.citationTitle}</h3>
            <button type="button" className="fr-pill-btn fr-copy-btn" onClick={handleCopyBibtex}>
              {copied ? t.copiedBibtex : t.copyBibtex}
            </button>
          </div>
          <pre className="fr-bibtex">{BIBTEX}</pre>
          <div className="fr-footer-bottom">
            <span>{t.footerAttr}</span>
            <div className="fr-footer-links">
              <button type="button" onClick={onOpenWorkbench}>
                {t.workbenchBtn}
              </button>
              <button type="button" onClick={onOpenLegacy}>
                {t.legacyBtn}
              </button>
            </div>
          </div>
        </div>
      </footer>
    </div>
  )
}
