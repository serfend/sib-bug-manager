import { useEffect, useState } from 'react'
import { ArrowRight, UserPlus } from 'lucide-react'
import { useSubmission } from '../../core/draft-guard'
import type { InvitePreset } from './members'
import { request } from './session'

type Preview = {
  project: number | null
  name: string | null
  role: string
  roleName?: string
  preset?: InvitePreset
  account?: { id: number; name: string; role: string; roleName?: string; authorized: boolean }
}

export function useInvitePreview(code: string, member?: number): {
  loading?: boolean; preview?: Preview; error?: string
} {
  const [result, set] = useState<{ code: string; member?: number; preview?: Preview; error?: string }>()
  // Don't send partial codes while a user is typing into the registration form.
  const complete = /^[\w-]{43}$/.test(code)
  useEffect(() => {
    if (!complete) return
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)])
    request('auth/invite', { code }, signal).then((preview) => {
      if (!signal.aborted) set({ code, member, preview })
    }).catch((e) => {
      if (!controller.signal.aborted)
        set({ code, member, error: e.name === 'Error' ? e.message : '无法加载邀请，请稍后重试' })
    })
    return () => controller.abort()
  }, [code, member, complete])
  if (!complete) return {}
  return result?.code === code && result.member === member ? result : { loading: true }
}

export function InviteSummary({ preview }: { preview: Preview }) {
  return (
    <p className="invite-summary">
      <strong>{preview.project === null ? '整个工作区（含今后新建的项目）' : preview.name}</strong>
      {preview.roleName ?? preview.role}
    </p>
  )
}

export function AcceptInvite({ preview, code, entering, enter, switchAccount }: {
  preview: Preview
  code: string
  entering: boolean
  enter: (project?: number | null) => void
  switchAccount: (register: boolean) => void
}) {
  const [busy, run] = useSubmission()
  const [error, report] = useState('')
  const { id, name, role, authorized } = preview.account!
  const mismatch = !authorized && role !== preview.role
  const locked = busy || entering
  if (preview.preset) return <>
    <h1>新用户邀请</h1>
    <InviteSummary preview={preview} />
    <p className="invite-recipient">受邀用户：{[preview.preset.name, preview.preset.login].filter(Boolean).join(' · ')}</p>
    <p>当前已登录为 {name}。注册后将切换至新账号，当前账号的权限不变。</p>
    <button className="btn primary" disabled={locked} onClick={() => switchAccount(true)}>
      <UserPlus size={16} />注册新账号
    </button>
    <div className="sign-actions">
      <button className="link" disabled={locked} onClick={() => enter()}>返回工作区</button>
    </div>
  </>
  function accept() {
    if (authorized) return enter(preview.project)
    return run(async () => {
      report('')
      try {
        const result = await request('auth/accept', { code, actor: id }, AbortSignal.timeout(20000))
        enter(result.project)
      } catch (e) {
        report(e instanceof Error && e.name === 'Error' ? e.message : '无法确认邀请状态，请刷新重试')
      }
    })
  }
  return (
    <>
      <h1>{preview.project === null ? '工作区邀请' : '项目邀请'}</h1>
      <InviteSummary preview={preview} />
      <p>当前账号：{name} · {preview.account?.roleName ?? role}</p>
      {authorized && <p>已有访问权限，无需使用邀请。</p>}
      {mismatch && <p role="alert">邀请角色与当前账号不一致，请联系管理员调整权限。</p>}
      {error && <p role="alert">{error}</p>}
      {!mismatch && (
        <button className="btn primary" disabled={locked} onClick={accept}>
          {locked ? '正在进入…' : authorized ? '直接打开' : '接受邀请'}
          <ArrowRight size={16} />
        </button>
      )}
      <div className="sign-actions">
        <button className="link" disabled={locked} onClick={() => switchAccount(false)}>使用其他账号</button>
        <button className="link" disabled={locked} onClick={() => enter()}>返回工作区</button>
      </div>
    </>
  )
}
