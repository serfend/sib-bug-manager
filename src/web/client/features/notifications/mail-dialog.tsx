import { lazy, Suspense } from 'react'
import { createPortal } from 'react-dom'
import { ChunkSkeleton } from '../../ui/chunk-skeleton'
import { Modal } from '../../ui/controls'
import type { MailProps } from './mail-settings'

const MailSettings = lazy(() => import('./mail-settings').catch(() => ({
  default: ({ title, close }: MailProps) => <Modal title={title} close={close} small>
    <div role="alert">邮箱设置加载失败。<button className="link" onClick={() => location.reload()}>刷新页面</button></div>
  </Modal>,
})))

export function MailDialog(props: MailProps) {
  const system = props.title === '系统邮箱'
  const loading = <Modal title={system ? <span className="system-mail-title">{props.title}</span> : props.title}
    close={props.close} small={!system}>
    <ChunkSkeleton label={props.title} layout="form" />
  </Modal>
  return createPortal(<Suspense fallback={loading}><MailSettings {...props} /></Suspense>, document.body)
}
