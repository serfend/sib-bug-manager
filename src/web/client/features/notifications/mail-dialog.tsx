import { lazy, Suspense } from 'react'
import { createPortal } from 'react-dom'
import { Modal } from '../../ui/controls'
import type { MailProps } from './mail-settings'

const MailSettings = lazy(() => import('./mail-settings').catch(() => ({
  default: ({ title, close }: MailProps) => <Modal title={title} close={close} small>
    <div role="alert">邮箱设置加载失败。<button className="link" onClick={() => location.reload()}>刷新页面</button></div>
  </Modal>,
})))

export function MailDialog(props: MailProps) {
  const loading = <Modal title={props.title} close={props.close} small>
    <small role="status">正在加载邮箱设置…</small>
  </Modal>
  return createPortal(<Suspense fallback={loading}><MailSettings {...props} /></Suspense>, document.body)
}
