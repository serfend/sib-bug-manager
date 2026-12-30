import { useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, ChevronRight, ListFilter, Minus, RotateCcw, Settings, SlidersHorizontal, X } from 'lucide-react'
import { defaultNotifications, policyBatchLimit } from '../../../../shared/chat-members.mjs'
import type { ChatRoom, GroupDelivery, GroupNotifications, GroupPolicyChange } from '../../../../shared/chat-types'
import { useApp } from '../../core/workspace'
import { IconButton, MenuItem, Modal, Popup } from '../../ui/controls'
import type { InboxProps } from './chat-model'
import { flags, modes, policyMode, setPolicyMode, type PolicyMode } from './group-policy'
import { RoomAvatar } from './inbox'
import { SearchField } from './people'
import './group-message-manager.css'

type Draft = { mode?: PolicyMode; notifications?: Partial<GroupNotifications> }
type Policy = {
  room: ChatRoom
  name: string
  savedMode: PolicyMode
  mode: PolicyMode
  notifications: GroupNotifications
  change?: GroupPolicyChange
}

function policyFor(room: ChatRoom, initial: GroupDelivery, draft?: Draft): Policy {
  const name = room.remark || room.name
  const original = room.notifications ?? defaultNotifications
  const savedMode = policyMode(initial)
  const mode = draft?.mode ?? savedMode
  const notifications = { ...original, ...draft?.notifications }
  const changed = flags.filter(([key]) => original[key] !== notifications[key])
  const policy: Policy = { room, name, savedMode, mode, notifications }
  if (changed.length || mode !== savedMode) {
    // Only send changed switches. Other preferences can still change on another device.
    const change: GroupPolicyChange = { id: room.id }
    if (mode !== savedMode || !room.delivery) change.delivery = setPolicyMode(initial, mode)
    if (changed.length) change.notifications = Object.fromEntries(changed.map(([key]) => [key, notifications[key]]))
    policy.change = change
  }
  return policy
}

function ModePicker({ mode, name, choose, filter, disabled }: {
  mode?: PolicyMode; name: string; choose: (mode?: PolicyMode) => void; filter?: boolean; disabled?: boolean
}) {
  const option = modes.find(([value]) => value === mode)
  const Icon = filter ? ListFilter : option?.[2] ?? SlidersHorizontal
  const label = option?.[1] ?? (filter ? '全部接收策略' : '多种策略')
  return <Popup className={'policy-picker ' + (filter ? 'policy-filter' : 'policy-delivery')} disabled={disabled}
    name={name} tip={label} wide={196} align={filter ? 'right' : 'left'}
    trigger={<><Icon size={16} data-mode={mode} /><span>{label}</span><ChevronDown size={14} /></>}>
    {close => <>
      {filter && <MenuItem selected={!mode} onClick={() => { choose(); close() }}>
        <ListFilter size={16} />全部接收策略
      </MenuItem>}
      {modes.map(([value, text, Symbol]) => <MenuItem key={value} selected={mode === value}
        onClick={() => { choose(value); close() }}>
        <Symbol size={16} />{text}
      </MenuItem>)}
    </>}
  </Popup>
}

type Edit = (items: Policy[], patch: Draft) => void

function PolicyControls({ items, batch, disabled, edit }: {
  items: Policy[]; batch?: boolean; disabled: boolean; edit: Edit
}) {
  const mode = items.every(item => item.mode === items[0].mode) ? items[0].mode : undefined
  const active = items.filter(item => item.mode !== 'blocked')
  const prefix = batch ? '批量设置' : items[0].name + '的'
  return <>
    <ModePicker mode={mode} name={prefix + '消息接收策略'} disabled={disabled}
      choose={value => edit(items, { mode: value })} />
    <div className="policy-flags">
      {flags.map(([key, label]) => {
        const enabled = active.filter(item => item.notifications[key]).length
        const mixed = enabled > 0 && enabled < active.length
        const title = !active.length ? '已屏蔽' : mixed ? '部分开启' : enabled ? '已开启' : '已关闭'
        return <button type="button" key={key} role={batch ? 'checkbox' : 'switch'} aria-label={prefix + label}
          aria-checked={mixed ? 'mixed' : !!enabled} title={label + '：' + title} disabled={disabled || !active.length}
          onClick={() => edit(active, { notifications: { [key]: enabled !== active.length } })}>
          <span className="policy-mobile-label">{label}</span>
          <span className="policy-toggle">{mixed && <Minus size={12} strokeWidth={3} />}</span>
        </button>
      })}
    </div>
  </>
}

export function GroupMessageManager({ rooms, activity, save, close }: Pick<InboxProps, 'rooms' | 'activity'> & {
  save: (changes: GroupPolicyChange[]) => Promise<void>; close: () => void
}) {
  const { toast } = useApp()
  const [query, search] = useState('')
  const [filter, setFilter] = useState<PolicyMode>()
  const [onlySelected, restrict] = useState(false)
  const [selection, select] = useState(new Set<string>())
  const [drafts, update] = useState(new Map<string, Draft>())
  const [busy, wait] = useState(false)
  const [error, report] = useState('')
  const term = query.trim().toLowerCase()
  const groups = rooms.filter(room => room.kind !== 'direct')
    .map(room => policyFor(room, activity(room).delivery, drafts.get(room.id)))
    .sort((a, b) => Number(b.room.kind === 'project') - Number(a.room.kind === 'project') ||
      a.name.localeCompare(b.name, 'zh-CN') || a.room.id.localeCompare(b.room.id))
  const selected = groups.filter(({ room }) => selection.has(room.id))
  const only = onlySelected && !!selected.length
  // Filter by saved policy, so rows don't disappear in the middle of an edit.
  const visible = groups.filter(({ room, name, savedMode }) =>
    (!only || selection.has(room.id)) && (!filter || filter === savedMode) &&
    (!term || name.toLowerCase().includes(term) || room.name.toLowerCase().includes(term)))
  const checked = visible.filter(({ room }) => selection.has(room.id)).length
  const all = !!visible.length && checked === visible.length
  const changes = groups.flatMap(item => item.change ? [item.change] : [])
  const blocking = changes.filter(change => change.delivery?.mode === 'blocked').length
  const tooMany = changes.length > policyBatchLimit
  function toggle(items: Policy[], value: boolean) {
    const next = new Set(selection)
    for (const { room } of items) {
      if (value) next.add(room.id)
      else next.delete(room.id)
    }
    select(next)
    if (!next.size) restrict(false)
  }
  const edit: Edit = (items, patch) => {
    const next = new Map(drafts)
    for (const { room, savedMode } of items) {
      const draft = next.get(room.id)
      const mode = patch.mode ?? draft?.mode
      const notifications = { ...draft?.notifications, ...patch.notifications }
      const original = room.notifications ?? defaultNotifications
      for (const [key] of flags) if (notifications[key] === original[key]) delete notifications[key]
      next.set(room.id, { mode: mode === savedMode ? undefined : mode, notifications })
    }
    update(next)
    report('')
  }
  async function submit() {
    if (busy || !changes.length || tooMany) return
    wait(true)
    try {
      await save(changes)
      toast('已更新 ' + changes.length + ' 个群的消息设置')
      close()
    } catch (reason) {
      report((reason as Error).message)
      wait(false)
    }
  }
  const title = <><span className="policy-crumb" aria-hidden="true">
    <Settings size={17} />即时沟通设置<ChevronRight size={15} />
  </span>群消息管理</>
  return createPortal(<Modal title={title} close={() => !busy && close()} footer={<>
    <div className="policy-summary" aria-live="polite">
      {changes.length > 0 && <IconButton icon={RotateCcw} name="撤销全部修改" disabled={busy}
        onClick={() => { update(new Map()); report('') }} />}
      {changes.length ? '已修改 ' + changes.length + ' 个群' : '共 ' + groups.length + ' 个群'}
    </div>
    <button className="btn" disabled={busy} onClick={close}>取消</button>
    <button className="btn primary" disabled={!changes.length || tooMany || busy} onClick={submit}>{busy ? '保存中…' : '保存'}</button>
  </>}>
    <div className="policy-manager">
      <div className="policy-tools">
        <SearchField label="搜索群名或群聊备注" value={query} change={search} />
        <ModePicker filter mode={filter} name="筛选接收策略" choose={setFilter} />
        <label><input type="checkbox" checked={only} disabled={!selected.length} onChange={e => restrict(e.target.checked)} />仅看已选</label>
      </div>
      <div className="policy-row policy-head">
        <label><input type="checkbox" aria-label="全选当前列表" checked={all} disabled={busy || !visible.length}
          ref={el => { if (el) el.indeterminate = !!checked && !all }} onChange={() => toggle(visible, !all)} />
          <span>群聊 ({visible.length})</span>
        </label>
        <span>消息接收策略</span>
        <div className="policy-flags">{flags.map(([key, label]) => <span key={key}>{label}</span>)}</div>
      </div>
      {selected.length > 0 && <div className="policy-row policy-batch" role="group" aria-label="批量设置">
        <div className="policy-chosen"><div><strong>批量设置</strong><span>已选 {selected.length} 个群</span></div>
          <IconButton icon={X} name="清空选择" onClick={() => toggle(selected, false)} />
        </div>
        <PolicyControls items={selected} batch disabled={busy} edit={edit} />
      </div>}
      <div className="policy-list" style={{ '--policy-rows': Math.max(3, groups.length) } as CSSProperties}>
        {visible.map(item => {
          const { room, name } = item
          const chosen = selection.has(room.id)
          return <div key={room.id} className="policy-row policy-item" role="group" aria-label={name} data-selected={chosen}>
            <label>
              <input type="checkbox" aria-label={'选择' + name} checked={chosen} disabled={busy}
                onChange={() => toggle([item], !chosen)} />
              <RoomAvatar room={room} size={36} />
              <span className="policy-name">
                <span className="policy-caption"><strong className="truncate" title={name}>{name}</strong>
                  {item.change && <i aria-label="已修改" title="已修改" />}</span>
                <small className="truncate" title={room.name}>{room.members.length} 人
                  {room.dismissed && ' · ' + (room.dismissed === 'hide' ? '已隐藏' : '已删除会话')}
                  {room.remark && ' · ' + room.name}</small>
              </span>
            </label>
            <PolicyControls items={[item]} disabled={busy} edit={edit} />
          </div>
        })}
        {!visible.length && <div className="empty" role="status">{groups.length ? '没有匹配的群聊' : '暂无群聊'}</div>}
      </div>
      {(error || tooMany || blocking > 0) && <div className="policy-warning" role="alert">
        {error || (tooMany ? '一次最多修改 ' + policyBatchLimit + ' 个群' :
          '将屏蔽 ' + blocking + ' 个群，屏蔽期间的新消息不会补发。')}
      </div>}
    </div>
  </Modal>, document.body)
}
