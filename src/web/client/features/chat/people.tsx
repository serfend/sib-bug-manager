import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { MessageCircle, Search, X } from 'lucide-react'
import type { ContactGroup } from '../../../../shared/chat-types'
import { groupLimit } from '../../../../shared/chat-members.mjs'
import { useApp, type Member } from '../../core/workspace'
import { IconButton, Modal, SelectionGroup } from '../../ui/controls'
import { memberTitle } from '../../ui/people'
import { PresenceAvatar, PresenceLabel } from './presence'
import type { InboxProps } from './chat-model'
import { useDirectChat } from './member-actions'
import { useFriends } from './friend-actions'
import { ContactTree, matchMember, useContacts } from './contact-tree'

const modes = ['私聊', '群聊'] as const
const sources = ['全部成员', '联系人分组', '组织架构'] as const
export { groupLimit }

export function SearchField({ label, placeholder = label, value, change }: {
  label: string; placeholder?: string; value: string; change: (value: string) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  return <div className="chat-inbox-search">
    <Search size={16} aria-hidden="true" />
    <input ref={input} type="search" value={value} placeholder={placeholder} aria-label={label}
      onChange={(e) => change(e.target.value)} />
    {value && <IconButton name="清空搜索" icon={X} onClick={() => {
      change('')
      input.current?.focus()
    }} />}
  </div>
}

export function PersonInfo({ member, hint }: { member: Member; hint?: string }) {
  const remark = useFriends().profiles[member.id]?.remark
  const role = member.roleName ?? member.role
  return <>
    <PresenceAvatar member={member} size={34} />
    <span className="presence-caption grow">
      <span>
        <strong className="chat-person-name truncate" title={memberTitle(member)}>{remark || member.name}</strong>
        <small>{hint || <PresenceLabel id={member.id} compact />}</small>
      </span>
      <small className="truncate" title={memberTitle(member) + ' · ' + role}>{member.login || role}</small>
    </span>
  </>
}

export function Contacts({ people, direct, picker }: {
  people: Member[]; direct?: (id: number) => Promise<void>; picker?: boolean
}) {
  const { start, opening } = useDirectChat(direct)
  const { profiles, viewProfile } = useFriends()
  return people.map(member => {
    const name = profiles[member.id]?.remark || member.name
    const chat = '与' + name + '私聊'
    const home = '查看' + name + '的主页'
    if (picker) return <button key={member.id} className="chat-person" title={chat} aria-label={chat}
      disabled={!!opening} onClick={() => start(member.id)}><PersonInfo member={member} /><MessageCircle size={16} /></button>
    return <div key={member.id} className="contact-row">
      <button className="chat-person" aria-label={home} title={home} onClick={() => viewProfile(member.id)}>
        <PersonInfo member={member} />
      </button>
      {direct && <IconButton name={chat} icon={MessageCircle} disabled={!!opening}
        aria-busy={member.id === opening} onClick={() => start(member.id)} />}
    </div>
  })
}

export type Picker = { kind: 'chat' } | { kind: 'group'; name?: string; members?: number[] } |
  { kind: 'contacts'; group?: ContactGroup; rev: number }

export function PeopleDialog({ close, submit, existing, enabled, projectGroup, picker }: {
  close: () => void
  picker?: Picker
  enabled: number[]
  submit: InboxProps['create']
  existing?: number[]
  projectGroup?: boolean
}) {
  const { user, members } = useApp()
  const { profiles } = useFriends()
  const editing = picker?.kind === 'contacts'
  const initial = editing ? picker.group : picker?.kind === 'group' ? picker : undefined
  const title = existing ? '邀请成员' : editing ? (picker.group ? '编辑联系人分组' : '新建联系人分组') :
    picker?.kind === 'group' ? '创建群聊' : '发起会话'
  const [mode, setMode] = useState<typeof modes[number]>(picker?.kind === 'chat' ? '私聊' : '群聊')
  const [source, setSource] = useState<typeof sources[number]>('全部成员')
  const directory = useContacts(source !== '全部成员')
  const [name, setName] = useState(initial?.name ?? '')
  const [query, setQuery] = useState('')
  const [chosen, setChosen] = useState<number[]>(initial?.members ?? [])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const active = new Set(enabled)
  const candidates = members.filter((m) => m.id !== user.id && active.has(m.id) && !existing?.includes(m.id))
  const term = query.trim().toLowerCase()
  const visible = candidates.filter((m) => matchMember(m, term, profiles[m.id]))
  const picked = new Set(chosen)
  const selected = candidates.filter((m) => picked.has(m.id))
  const limit = editing ? Infinity : groupLimit - (projectGroup ? 1 : existing?.length ?? 1)
  const valid = existing ? selected.length > 0 : (editing || selected.length >= 2) && !!name.trim()
  async function confirm(ids: number[]) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await submit(ids, !existing && mode === '群聊' ? name.trim() : undefined)
      close()
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败，请重试')
    } finally {
      setBusy(false)
    }
  }
  function render(people: Member[]) {
    if (mode === '私聊') return <Contacts picker people={people} direct={(id) => confirm([id])} />
    return people.map(member => {
      const checked = picked.has(member.id)
      return <label className="chat-person" key={member.id}>
        <input type="checkbox" aria-label={member.name} checked={checked}
          disabled={busy || (!checked && selected.length >= limit)}
          onChange={() => setChosen(checked ? chosen.filter((id) => id !== member.id) : [...chosen, member.id])} />
        <PersonInfo member={member} />
      </label>
    })
  }
  function bulk(people: Member[], name: string) {
    if (mode === '私聊' || !people.length) return null
    const ids = new Set(people.map(m => m.id))
    const add = [...ids].filter(id => !picked.has(id))
    const over = selected.length + add.length > limit
    const action = add.length ? '全选' : '取消全选'
    return <button className="link" aria-label={action + name} disabled={busy || over}
      title={over ? '超出群人数上限' : action + name}
      onClick={() => setChosen(add.length ? [...chosen, ...add] : chosen.filter(id => !ids.has(id)))}>{action}</button>
  }
  return createPortal(<Modal small title={title} close={() => !busy && close()}
    footer={mode === '群聊' && <>
      <small className="grow" role="status">{selected.length < limit ?
        '已选 ' + selected.length + ' 人' : '已达群人数上限'}</small>
      <button className="btn" disabled={busy} onClick={close}>取消</button>
      <button className="btn primary" disabled={!valid || busy || selected.length > limit}
        aria-busy={busy} onClick={() => confirm(selected.map((m) => m.id))}>
        {existing ? '确认邀请' : editing ? '保存分组' : '创建群聊'}
      </button>
    </>}>
    <div className="chat-people-dialog">
      {existing ? <div className="chat-invite-notice">新成员加入后可以查看此群的历史消息。</div> :
        picker?.kind === 'chat' && <SelectionGroup aria-label="会话类型">
          {modes.map((item) => <button key={item} aria-pressed={mode === item} disabled={busy}
            className={mode === item ? 'selected' : ''} onClick={() => {
              setMode(item)
              setError('')
            }}>{item}</button>)}
        </SelectionGroup>}
      {!existing && mode === '群聊' && <label className="field">
        {editing ? '分组名称' : '群聊名称'}
        <input value={name} maxLength={40} placeholder={editing ? '输入分组名称' : '输入群聊名称'} disabled={busy}
          onChange={(e) => setName(e.target.value)} />
      </label>}
      {mode === '群聊' && !existing && !editing && <strong>群成员 <small>（至少 2 人）</small></strong>}
      <SelectionGroup aria-label="联系人来源">
        {sources.map(item => <button key={item} aria-pressed={source === item} disabled={busy}
          className={source === item ? 'selected' : ''} onClick={() => { setSource(item); setQuery('') }}>{item}</button>)}
      </SelectionGroup>
      <SearchField label={source === '全部成员' ? '搜索姓名、账号或角色' : source === '组织架构' ? '搜索部门或成员' : '搜索分组或成员'}
        value={query} change={setQuery} />
      {mode === '群聊' && selected.length > 0 && <div className="chat-picked" aria-label="已选成员">
        {selected.map((m) => <button key={m.id} disabled={busy} aria-label={'移除' + m.name} title={memberTitle(m)}
          onClick={() => setChosen(chosen.filter((id) => id !== m.id))}>
          <span className="truncate">{m.name}</span><X size={13} />
        </button>)}
      </div>}
      {error && <div className="chat-invite-error" role="alert">{error}</div>}
      <div className="chat-people-list" key={source}>
        {source !== '全部成员' && candidates.length ? <ContactTree directory={directory} org={source === '组织架构'}
          people={candidates} term={term} render={render} actions={bulk} /> :
          visible.length ? render(visible) : <div className="empty" role="status">
          {candidates.length ? '没有匹配的成员' : existing ? '项目成员均已入群' : '暂无其他项目成员'}
        </div>}
      </div>
    </div>
  </Modal>, document.body)
}
