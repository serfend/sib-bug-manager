import { useLayoutEffect, useRef, useState } from 'react'
import { useApp } from './workspace'

export type DraftStatus = {
  busy: boolean
  modified?: boolean
  attachments?: boolean
  comment?: boolean
}

function unsaved({ modified, attachments, comment }: DraftStatus) {
  return [modified && '未保存的修改', attachments && '未上传的附件', comment && '未发送的评论']
    .filter(Boolean)
    .join('和')
}

export function canDiscard(status: DraftStatus) {
  if (status.busy) return false
  const content = unsaved(status)
  return !content || window.confirm(`确定放弃${content}吗？`)
}

export function usePageGuard(status?: DraftStatus) {
  // System dialogs are also available before the first project exists.
  const canLeaveDialog = useApp()?.canLeaveDialog
  useLayoutEffect(() => {
    if (!status) return
    // The workspace checks this before handling hash navigation or a desktop activation.
    if (canLeaveDialog) canLeaveDialog.current = () => canDiscard(status)
    const unload = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = true
    }
    if (status.busy || unsaved(status)) window.addEventListener('beforeunload', unload)
    return () => {
      if (canLeaveDialog) canLeaveDialog.current = null
      window.removeEventListener('beforeunload', unload)
    }
  }, [canLeaveDialog, status])
}

export function useSubmission() {
  const running = useRef(false)
  const [busy, setBusy] = useState(false)
  async function run(submit: () => Promise<void>) {
    if (running.current) return
    running.current = true
    setBusy(true)
    try {
      await submit()
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  return [busy, run] as const
}
