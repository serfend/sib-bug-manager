import { lazy, Suspense } from 'react'
import { Activity, Mailbox, PackageOpen, ScrollText, Wrench } from 'lucide-react'
import { operationsManagement, systemLogs, toolManagement } from '../../core/navigation'
import type { Workspace } from '../../core/workspace'

export const systemItems = [
  [toolManagement, Wrench], ['系统邮箱', Mailbox], ['系统更新', PackageOpen],
  [operationsManagement, Activity], [systemLogs, ScrollText],
] as const

const Monitor = lazy(() => import('./operations').catch(() => ({
  default: () => <div className="empty" role="alert">
    运维管理加载失败<button className="link" onClick={() => location.reload()}>刷新页面</button>
  </div>,
})))

export function Operations({ actor, embedded }: { actor: number; embedded?: boolean }) {
  return <Suspense fallback={<div role="status" className="empty">正在加载运维管理…</div>}>
    <Monitor actor={actor} embedded={embedded} />
  </Suspense>
}

const LogPage = lazy(() => import('./system-logs').catch(() => ({
  default: () => <div className="empty" role="alert">
    系统日志加载失败<button className="link" onClick={() => location.reload()}>刷新页面</button>
  </div>,
})))

export function SystemLogs({ data, embedded }: { data: Workspace; embedded?: boolean }) {
  return <Suspense fallback={<div role="status" className="empty">正在加载系统日志…</div>}>
    <LogPage data={data} embedded={embedded} />
  </Suspense>
}
