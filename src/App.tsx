import { App as AntApp, ConfigProvider, message, Spin, theme } from 'antd'
import { useCallback, useEffect, useState } from 'react'
import { Header } from './components/Header'
import { SceneSidebar } from './components/SceneSidebar'
import { SimulationView } from './components/SimulationView'
import { SensorPanel } from './components/SensorPanel'
import { MapPanel } from './components/MapPanel'
import { TrainingPanel } from './components/TrainingPanel'
import { ChartsPanel } from './components/ChartsPanel'
import { RobotPanel } from './components/RobotPanel'
import { StatusBar } from './components/StatusBar'
import { AuthScreen } from './components/AuthScreen'
import { authService, type AuthUser } from './services/authService'
import { useAppStore } from './store/useAppStore'
import { FireEpisodeWorkspace } from './components/FireEpisodeWorkspace'
import './App.css'

function isLegacyPlatform(): boolean {
  return new URLSearchParams(window.location.search).get('view') === 'legacy-platform'
}

function Dashboard({ user, onLogout, onOpenFireWorkspace }: { user: AuthUser; onLogout: () => void; onOpenFireWorkspace: () => void }) {
  const [messageApi, holder] = message.useMessage()
  const { initialize, tick, appendMetrics } = useAppStore()
  const notify = useCallback((text: string) => void messageApi.info(text), [messageApi])
  useEffect(() => { void initialize().catch((error: unknown) => messageApi.error(error instanceof Error ? error.message : '数据初始化失败')) }, [initialize, messageApi])
  useEffect(() => {
    // Mock 模式下驱动计时器和动态图表；组件卸载时必须同时清理定时器与事件监听。
    const clock = window.setInterval(tick, 1000); const metrics = window.setInterval(appendMetrics, 2500)
    const reserved = (event: Event) => notify(`${(event as CustomEvent<string>).detail}接口已预留，等待后端接入`)
    window.addEventListener('reserved-action', reserved)
    return () => { window.clearInterval(clock); window.clearInterval(metrics); window.removeEventListener('reserved-action', reserved) }
  }, [appendMetrics, notify, tick])
  return <div className="app-shell">{holder}<Header user={user} onLogout={onLogout}/><button className="fire-dashboard-launch" onClick={onOpenFireWorkspace}>打开火情案例 · 实时运行与 3D 自由展示 →</button><main className="dashboard"><SceneSidebar notify={notify}/><div className="center-column"><SimulationView notify={notify}/><div className="lower-row"><TrainingPanel notify={notify}/><ChartsPanel/></div></div><aside className="right-column"><SensorPanel/><MapPanel/><RobotPanel/></aside></main><StatusBar displayName={user.displayName}/></div>
}

function AuthenticatedApp() {
  const [legacyMode, setLegacyMode] = useState(isLegacyPlatform)
  const [user, setUser] = useState<AuthUser | null>(null); const [checking, setChecking] = useState(isLegacyPlatform); const [messageApi, holder] = message.useMessage()
  // 默认直接进入火情研究工作台；仅在切回 ?view=legacy-platform 时恢复旧版认证会话。
  useEffect(() => {
    if (!legacyMode) return
    let active = true
    authService.me().then(({ user: current }) => { if (active) setUser(current) }).catch(() => { if (active) setUser(null) }).finally(() => { if (active) setChecking(false) })
    return () => { active = false }
  }, [legacyMode])
  const openLegacyPlatform = () => {
    window.history.replaceState(null, '', `${window.location.pathname}?view=legacy-platform`)
    setChecking(true)
    setLegacyMode(true)
  }
  const openFireWorkspace = () => {
    window.history.replaceState(null, '', window.location.pathname)
    setLegacyMode(false)
  }
  const logout = async () => { try { await authService.logout(); setUser(null); messageApi.success('已安全退出登录') } catch (error) { messageApi.error(error instanceof Error ? error.message : '退出失败') } }
  if (!legacyMode) return <FireEpisodeWorkspace onBack={openLegacyPlatform}/>
  if (checking) return <div className="auth-loading">{holder}<Spin size="large"/><span>正在验证安全会话…</span></div>
  return <>{holder}{user ? <Dashboard user={user} onLogout={() => void logout()} onOpenFireWorkspace={openFireWorkspace}/> : <AuthScreen onAuthenticated={setUser} onOpenDemo={openFireWorkspace}/>}</>
}

export default function App() { return <ConfigProvider theme={{ algorithm: theme.darkAlgorithm, token: { colorPrimary: '#18a8df', colorBgBase: '#07131d', colorText: '#b9cad6', borderRadius: 2, fontFamily: 'Inter, "Microsoft YaHei", system-ui, sans-serif' }, components: { Button: { defaultBg: '#0d2231', defaultBorderColor: '#20445c' }, Segmented: { itemSelectedBg: '#16415a' } } }}><AntApp><AuthenticatedApp/></AntApp></ConfigProvider> }
