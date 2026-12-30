import { useEffect, useRef, useState, type ComponentProps } from 'react'
import { createPortal } from 'react-dom'
import { Mail, MailX, Search, UserPlus } from 'lucide-react'
import { isAdmin } from '../../../shared/permissions.mjs'
import { useApp } from '../core/workspace'
import { InviteDialog } from '../features/accounts/members'
import { request } from '../features/accounts/session'
import { MenuItem, Popup } from './controls'
import { Person } from './people'
import './owner-picker.css'

function AssignmentMail() {
  const [state, setState] = useState<'loading' | 'enabled' | 'disabled' | 'unknown'>('loading')
  useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5000)])
    request('mail/availability', undefined, signal).then(({ available }) => {
      if (!signal.aborted) setState(available === true ? 'enabled' : available === false ? 'disabled' : 'unknown')
    }).catch(() => {
      if (!controller.signal.aborted) setState('unknown')
    })
    return () => controller.abort()
  }, [])
  const Icon = state === 'disabled' ? MailX : Mail
  return <div className="owner-mail" role="status">
    <Icon size={15} aria-hidden="true" />
    {{
      loading: '正在查询邮件提醒状态…',
      enabled: '指派给他人时，仅向已验证邮箱并订阅指派提醒的负责人发送邮件。',
      disabled: '系统邮件提醒未启用，指派不会发送邮件。',
      unknown: '暂时无法确认邮件提醒状态。',
    }[state]}
  </div>
}

type Selection = { options: number[]; value: number; onChange: (id: number) => void }

function OwnerMenu({ options, value, onChange, invite }: Selection & { invite: () => void }) {
  const { members, user } = useApp()
  const [query, search] = useState('')
  const list = useRef<HTMLDivElement>(null)
  const term = query.trim().toLowerCase()
  const people = new Map(members.map((m) => [m.id, m]))
  const filtered = term ? options.filter((id) => {
    const member = people.get(id)
    return member && (member.name.toLowerCase().includes(term) || member.role.includes(term))
  }) : options
  return <>
    {options.length > 6 && <label className="owner-search">
      <Search size={15} />
      <input type="search" aria-label="搜索负责人" placeholder="搜索姓名或角色" value={query}
        onChange={(e) => search(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.key !== 'ArrowDown') return
          e.preventDefault()
          list.current?.querySelector('button')?.focus()
        }} />
    </label>}
    <div className="owner-options" ref={list}>
      {filtered.map((id) => (
        <MenuItem key={id} selected={id === value} onClick={() => onChange(id)}>
          <Person id={id} />
          {id !== 0 && <small aria-hidden="true">{people.get(id)?.role}</small>}
        </MenuItem>
      ))}
      {!filtered.length && <div className="menu-label">没有匹配的项目成员</div>}
    </div>
    {isAdmin(user) && <button type="button" className="owner-invite" onClick={invite}>
      <UserPlus size={16} />新增负责人
    </button>}
    <AssignmentMail />
  </>
}

export function OwnerPicker({ button, options, value, onChange }: Selection & {
  button: Pick<ComponentProps<typeof Popup>, 'name' | 'trigger' | 'className' | 'align'>
}) {
  const { user } = useApp()
  const [inviting, invite] = useState(false)
  return <>
    <Popup {...button} wide={300}>
      {(close) => <OwnerMenu options={options} value={value}
        onChange={(id) => { onChange(id); close() }}
        invite={() => { close(); invite(true) }} />}
    </Popup>
    {inviting && isAdmin(user) && createPortal(
      <InviteDialog forOwner close={() => invite(false)} />, document.body,
    )}
  </>
}
