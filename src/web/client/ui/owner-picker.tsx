import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Building2, ChevronDown, CircleAlert, Mail, MailX, Route, Search, UserPlus, UsersRound, X } from 'lucide-react'
import { canAssignOwners, canIssue, isAdmin } from '../../../shared/permissions.mjs'
import { ownerIds, sameOwners } from '../../../shared/issue-owners.mjs'
import { availableTransfer } from '../../../shared/transfer-presets.mjs'
import type { TransferPreset } from '../../../shared/workspace-types'
import { useTransfers } from '../features/issues/use-transfers'
import { useApp, type Draft, type Issue } from '../core/workspace'
import { InviteDialog } from '../features/accounts/members'
import { request } from '../features/accounts/session'
import { MenuItem, Popup } from './controls'
import { MemberMenu } from './member-picker'
import { Avatar, IssueOwners, MemberAvatar } from './people'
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

type Assign = (ids: number[], department?: string) => void

function OwnerNotice({ name, className, children }: { name: string; className: string; children: ReactNode }) {
  const [anchor, show] = useState<HTMLButtonElement>()
  const bubble = useRef<HTMLDivElement>(null)
  const id = useId()
  useLayoutEffect(() => {
    if (!anchor || !bubble.current) return
    const node = bubble.current
    const dismiss = () => show(undefined)
    const place = () => {
      const rect = anchor.getBoundingClientRect()
      if (rect.bottom <= 0 || rect.top >= innerHeight || rect.left >= innerWidth || rect.right <= 0) return dismiss()
      const center = rect.left + rect.width / 2
      const left = Math.max(10, Math.min(center - node.offsetWidth / 2, innerWidth - node.offsetWidth - 10))
      const above = rect.top > node.offsetHeight + 18
      node.style.left = left + 'px'
      node.style.top = (above ? rect.top - node.offsetHeight - 9 : rect.bottom + 9) + 'px'
      node.style.setProperty('--tip-x', Math.max(14, Math.min(center - left, node.offsetWidth - 14)) + 'px')
      node.dataset.side = above ? 'above' : 'below'
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      event.preventDefault()
      dismiss()
    }
    place()
    const timer = window.setTimeout(dismiss, 3200)
    window.addEventListener('pointerdown', dismiss, true)
    window.addEventListener('keydown', escape, true)
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    window.addEventListener('animationend', place)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('pointerdown', dismiss, true)
      window.removeEventListener('keydown', escape, true)
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
      window.removeEventListener('animationend', place)
    }
  }, [anchor])
  return <>
    <button type="button" className={className} aria-label={name} aria-describedby={anchor ? id : undefined}
      onBlur={() => show(undefined)} onClick={(event) => {
        event.stopPropagation()
        show(event.currentTarget)
      }}>{children}</button>
    {anchor && createPortal(
      <div ref={bubble} className="owner-notice" id={id} role="alert">
        <CircleAlert size={15} aria-hidden="true" />无权限修改负责人
      </div>, anchor.closest('dialog:modal') ?? document.body,
    )}
  </>
}

function OwnerMenu({ value, required, onChange, close, invite, allowDepartment }: {
  value?: number[]; required: boolean; onChange: Assign; close: () => void; invite?: () => void; allowDepartment: boolean
}) {
  const { user } = useApp()
  const [pending, select] = useState(value)
  const { items, contacts: eligible } = useTransfers()
  const [preset, apply] = useState<TransferPreset>()
  const [showPresets, switchTo] = useState(false)
  const [query, filter] = useState('')
  const shortcuts = items.filter(i => i.enabled)
  const matches = shortcuts.filter(item => [item.name, item.department, ...item.recipients.map(id => eligible.get(id)?.name)]
    .some(text => text?.toLowerCase().includes(query.trim().toLowerCase())))
  const people = [...eligible.values()]
  const options = required ? people : [{ id: 0, name: '未分配' }, ...people]
  const selected = pending?.filter((id) => eligible.has(id)) ?? []
  const requiredMissing = required && !selected.length
  const canSubmit = !requiredMissing && (!showPresets || !!preset) && pending !== undefined && pending.length === selected.length &&
    (!preset?.department || allowDepartment)
  const strip = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    search.current?.focus({ preventScroll: true })
  }, [showPresets])
  useLayoutEffect(() => {
    if (strip.current && !strip.current.contains(document.activeElement)) {
      strip.current.scrollLeft = strip.current.scrollWidth
    }
  }, [pending])
  function choose(id: number) {
    apply(undefined)
    select(!id ? [] : selected.includes(id) ? selected.filter((v) => v !== id) : [...selected, id])
  }
  return <>
    <div className="owner-heading">
      {shortcuts.length ? <div className="owner-modes" role="group" aria-label="指定方式">
        <button type="button" aria-pressed={!showPresets} onClick={() => switchTo(false)}>项目成员</button>
        <button type="button" className="owner-presets" aria-pressed={showPresets} onClick={() => switchTo(true)}>
          <Route size={14} />转接预设
        </button>
      </div> : <strong>选择负责人</strong>}
      {invite && isAdmin(user) && <button type="button" className="owner-invite" onClick={invite}>
        <UserPlus size={15} />新增负责人
      </button>}
    </div>
    {showPresets ? <>
      <div className="member-tools">
        <label className="member-search">
          <Search size={15} />
          <input type="search" aria-label="搜索转接预设" placeholder="搜索预设、部门或接收人" ref={search}
            value={query} onChange={e => filter(e.target.value)} />
        </label>
      </div>
      <div className="owner-preset-options">
        {matches.map(item => {
          const reason = !availableTransfer(item, eligible) ? '接收人需调整' :
            item.department && !allowDepartment ? '无权修改处理部门' : ''
          const target = [item.department, item.recipients.map(id => eligible.get(id)?.name).join('、')].filter(Boolean).join(' · ')
          return <MenuItem key={item.id} disabled={!!reason} selected={preset?.id === item.id}
            onClick={() => { apply(item); select(item.recipients) }}>
            {item.department ? <Building2 size={17} /> : <UsersRound size={17} />}
            <span className="owner-preset-item"><strong>{item.name}</strong><small>{reason || target}</small></span>
          </MenuItem>
        })}
        {!matches.length && <div className="menu-label">没有匹配的预设</div>}
      </div>
    </> : <MemberMenu name="负责人" options={options} selected={pending?.length === 0 ? [0] : selected}
      searchRef={search} onChoose={({ id }) => choose(id)} />}
    {preset && <div className="owner-preset-result" role="status">
      <Route size={14} /><span className="truncate">{preset.name}{preset.department && ' · ' + preset.department}</span>
    </div>}
    {!!selected.length && <div className="owner-selection" ref={strip} role="group" aria-label="已选负责人">
      {selected.map((id) => {
        const member = eligible.get(id)!
        return <button key={id} type="button" aria-label={'移除负责人 ' + member.name} title={member.name}
          onClick={(event) => {
            const sibling = event.currentTarget.nextElementSibling ?? event.currentTarget.previousElementSibling
            if (sibling instanceof HTMLButtonElement) sibling.focus()
            else search.current?.focus()
            switchTo(false)
            choose(id)
          }}>
          <Avatar member={member} size={20} /><span className="truncate">{member.name}</span>
          <X size={13} aria-hidden="true" />
        </button>
      })}
    </div>}
    {invite && <AssignmentMail />}
    <div className="owner-actions">
      <span aria-live="polite">{requiredMissing ? '至少选择 1 人' : <>已选 <b>{selected.length}</b> 人</>}</span>
      <button type="button" className="btn" onClick={close}>取消</button>
      <button type="button" className="btn primary" disabled={!canSubmit}
        onClick={() => !invite && !preset && value && sameOwners(selected, value) ? close() :
          onChange(selected, preset ? preset.department ?? '' : undefined)}>确定</button>
    </div>
  </>
}

type OwnerProps = { onChange: Assign } & (
  | { draft: Draft; issue?: Issue }
  | { issue: Issue; label?: string }
  | { selection: Issue[] }
)

export function OwnerPicker(props: OwnerProps) {
  const { user, project } = useApp()
  const [inviting, invite] = useState(false)
  const batch = 'selection' in props
  const form = 'draft' in props
  const issues = batch ? props.selection : props.issue ? [props.issue] : []
  const writable = issues.length ? issues.every((i) => canAssignOwners(user, i))
    : canAssignOwners(user, { project: project.id, reporter: user.id })
  if (batch && !writable) return null
  const value = batch ? undefined : form ? props.draft : props.issue
  const ids = value ? ownerIds(value) : []
  const required = project.defectProfile === 'gsx' || issues.some((i) => i.state === 1)
  const quick = !batch && !form
  const own = writable && quick && ids.length === 1 && ids[0] === user.id
  const label = 'label' in props ? props.label : undefined
  const name = batch ? '批量修改负责人' : label ?? '负责人'
  const content = !value ? '负责人' : own ? <span className="truncate" title={user.name}>{user.name}</span> :
    form && !ids.length && required ? '请选择' : <IssueOwners issue={value} full={!label} />
  const className = quick ? 'quick owner-trigger' : 'select owner-trigger'
  const trigger = quick ? content : <>{content}<ChevronDown size={14} /></>
  if (!writable) return <OwnerNotice name={name} className={className}>{trigger}</OwnerNotice>
  const picker = (
    <Popup name={name} className={className} wide={352} align={form ? 'right' : 'left'}
      key={issues.map((i) => i.id + ':' + i.rev).join(',') || project.id}
      trigger={trigger}>
      {(close) => <OwnerMenu value={batch ? undefined : ids} required={required} close={close}
        allowDepartment={project.defectProfile !== 'gsx' || issues.every(i => canIssue(user, 'edit', i))}
        onChange={(ids, department) => { props.onChange(ids, department); close() }}
        invite={form ? () => { close(); invite(true) } : undefined} />}
    </Popup>
  )
  return <>
    {own ? <span className="person"><MemberAvatar member={user} size={24} />{picker}</span> : picker}
    {inviting && isAdmin(user) && createPortal(
      <InviteDialog forOwner close={() => invite(false)} />, document.body,
    )}
  </>
}
