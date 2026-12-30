import { createRoot } from 'react-dom/client'
import { useWorkspace } from './core/use-workspace'
import { Login, NoProjects } from './features/accounts/login'
import { App } from './app/workspace-app'
import { UpdateBoundary } from './features/updates/system-update'
import { MotionProvider } from './ui/motion'

// Keep the global cascade independent of the component import order.
import './features/accounts/accounts.css'
import './features/analytics/analytics.css'
import './features/issues/views.css'
import './features/issues/attachments.css'
import './features/issues/product-model.css'
import './features/issues/plan-archive.css'
import './features/issues/sample-change.css'
import '@fontsource-variable/inter'
import '@fontsource-variable/noto-sans-sc'
import './ui/base.css'
import './app/shell.css'
import './features/analytics/metrics.css'
import './features/issues/issues.css'
import './app/overlays.css'
import './features/issues/board.css'
import './app/project-pages.css'
import './app/responsive.css'
import './features/issues/plan-views.css'
import './features/updates/updates.css'
import './features/notifications/mail-settings.css'
import './app/work-navigation.css'
import './features/accounts/user-management.css'
import './features/accounts/permission-management.css'
import './ui/motion.css'

function Root() {
  const { data, online, refresh, session, signedIn, reconnect } = useWorkspace()
  if (session.phase === 'login' || (session.phase === 'entering' && online))
    return <Login status={session.status} entering={session.phase === 'entering'} onSuccess={signedIn} />
  if (!data) {
    const reauth = session.phase === 'reauth'
    const loading = reauth ? '正在连接团队空间…' : '正在载入工作空间…'
    return (
      <div className="splash" role="status">
        <img src="/sib.svg" width="36" alt="SibTrack" />
        {online ? loading : reauth ? (
          <>
            <span role="alert">无法连接工作空间</span>
            <button className="btn" onClick={reconnect}>
              重新连接
            </button>
          </>
        ) : '连接中断，正在重试…'}
      </div>
    )
  }
  if (!data.projects.length) return <NoProjects key={data.actor} data={data} refresh={refresh} />
  return <App key={data.actor} data={data} online={online} refresh={refresh} />
}

createRoot(document.getElementById('root')!).render(
  <MotionProvider><UpdateBoundary><Root /></UpdateBoundary></MotionProvider>,
)
