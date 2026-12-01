import { useState } from 'react'
import './FireEpisodeWorkspace.css'

export function FireEpisodeWorkspace({ onBack }: { onBack: () => void }) {
  const [loaded, setLoaded] = useState(false)
  // Same-origin bundled document: no dependency on the old 8206/8208 servers.
  return <section className="fire-episode-workspace">
    <nav><strong>FIRE·RESCUE / 火情案例</strong><span>实时仿真 · 自由 3D 展示 · 三路决策观测</span><button onClick={onBack}>旧版 GS 平台（归档）</button></nav>
    {!loaded && <p role="status">正在载入案例工作区…</p>}
    <iframe title="火情案例实时工作区" src="/tools/fire-episode/demo.html" onLoad={() => setLoaded(true)} />
  </section>
}
