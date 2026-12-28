import { createRoot } from 'react-dom/client'
import { useWorkspace } from './core/use-workspace'
import { Login, NoProjects } from './features/accounts/login'
import { App } from './app/workspace-app'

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

function Root() {
  const { data, online, refresh, login } = useWorkspace()
  if (login || location.hash.startsWith('#invite=')) return <Login />
  if (!data)
    return (
      <div className="splash">
        <img src="/sib.svg" width="36" alt="SibTrack" />
        {online ? '正在载入工作空间…' : '连接中断，正在重试…'}
      </div>
    )
  if (!data.projects.length) return <NoProjects key={data.actor} data={data} refresh={refresh} />
  return <App key={data.actor} data={data} online={online} refresh={refresh} />
}

createRoot(document.getElementById('root')!).render(<Root />)
