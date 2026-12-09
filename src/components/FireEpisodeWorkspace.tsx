import { useState } from 'react'
import './FireEpisodeWorkspace.css'
import { FireShowcasePage } from './FireShowcasePage'

export function FireEpisodeWorkspace({ onBack }: { onBack: () => void }) {
  const initialWorkbench = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('view') === 'workbench'
  const [mode, setMode] = useState<'showcase' | 'workbench'>(initialWorkbench ? 'workbench' : 'showcase')
  const [loaded, setLoaded] = useState(false)

  if (mode === 'showcase') {
    return <FireShowcasePage onOpenWorkbench={() => setMode('workbench')} onOpenLegacy={onBack} />
  }

  // Same-origin bundled document: full research workbench & audit log viewer.
  return <section className="fire-episode-workspace">
    <nav>
      <strong>FIRE·RESCUE / 科研工作台</strong>
      <span>实时仿真 · 自由 3D 展示 · 三路决策观测与审计</span>
      <div style={{ display: 'flex', gap: 8 }}>
        <button onClick={() => setMode('showcase')}>✨ 返回展示页</button>
        <button onClick={onBack}>旧版 GS 平台（归档）</button>
      </div>
    </nav>
    {!loaded && <p role="status">正在载入案例工作区…</p>}
    <iframe title="火情案例实时工作区" src="/tools/fire-episode/demo.html" onLoad={() => setLoaded(true)} />
  </section>
}
