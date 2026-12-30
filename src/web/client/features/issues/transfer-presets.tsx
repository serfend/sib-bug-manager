import { useState } from 'react'
import {
  ArrowDown, ArrowUp, Building2, CircleAlert, FlaskConical, LockKeyhole, Pencil, Plus, Route,
  Search, Trash2, UsersRound, Zap,
} from 'lucide-react'
import { issueScope } from '../../../../shared/permissions.mjs'
import { availableTransfer, maxTransfers } from '../../../../shared/transfer-presets.mjs'
import { modules } from '../../../../shared/workspace.mjs'
import type { TransferMatch, TransferPreset } from '../../../../shared/workspace-types'
import { useApp } from '../../core/workspace'
import { IconButton, Modal } from '../../ui/controls'
import { Avatar } from '../../ui/people'
import { TransferEditor, TransferTrial } from './transfer-dialog'
import { useTransfers } from './use-transfers'
import './transfer-presets.css'

function conditions(match: TransferMatch) {
  const { module, priority, category, keyword } = match
  const labels = [module !== undefined && modules[module], priority !== undefined && 'P' + priority,
    category, keyword && '标题含「' + keyword + '」'].filter(Boolean)
  return labels.length ? labels : ['默认规则']
}

type Dialog = { kind: 'new' | 'trial' } | { kind: 'edit' | 'delete'; item: TransferPreset }

export default function TransferPresets() {
  const { user, project, toast, members } = useApp()
  const writable = issueScope(user, 'assign', project.id) !== 'none'
  const { items, data, contacts, problem, retry, save } = useTransfers(true, writable)
  const [dialog, show] = useState<Dialog>()
  const [busy, setBusy] = useState(false)
  const [error, fail] = useState('')
  const [filter, setFilter] = useState(0)
  const [query, search] = useState('')
  const term = query.trim().toLowerCase()
  const tabs = ['全部', '自动指定', '仅快捷', '已停用']
  const groups = [items, items.filter(i => i.enabled && i.match), items.filter(i => i.enabled && !i.match),
    items.filter(i => !i.enabled)]
  const names = new Map(members.map(m => [m.id, m.name]))
  const results = groups[filter].filter(i => !term || [i.name, i.department, ...i.recipients.map(id => names.get(id)),
    ...(i.match ? conditions(i.match) : [])].some(text => text && String(text).toLowerCase().includes(term)))
  const sorted = !filter && !term
  const close = () => { if (!busy) { show(undefined); fail('') } }
  async function update(input: object, success?: string) {
    if (busy || !writable) return
    setBusy(true)
    fail('')
    try {
      await save(input)
      if (dialog?.kind === 'new' || dialog?.kind === 'edit') { search(''); setFilter(0) }
      show(undefined)
      if (success) toast(success)
    } catch (err: any) {
      if (err.code === 'VIEWS_CHANGED') {
        show(undefined)
        retry()
        toast('偏好已在其他设备更新，已重新加载，请核对后重试')
      } else if (dialog) fail(err.message)
      else toast(err.message)
    } finally { setBusy(false) }
  }
  const noData = !items.length
  return <section className="transfer-page">
    <div className="heading">
      <h1>转接预设</h1>
      <small><LockKeyhole size={13} />{writable ? '仅自己可见' : '只读'}</small>
      <div className="grow" />
      <button className="btn" disabled={!groups[1].length || busy} onClick={() => show({ kind: 'trial' })}>
        <FlaskConical size={16} />规则试算
      </button>
      {writable && <button className="btn primary" disabled={busy || !data || items.length >= maxTransfers}
        title={items.length >= maxTransfers ? '最多保存 50 条预设' : undefined} onClick={() => show({ kind: 'new' })}>
        <Plus size={18} />新建预设
      </button>}
    </div>
    {problem ? <div className="empty" role="alert">{problem}<button className="btn" onClick={retry}>重试</button></div> :
      !data ? <div className="empty" role="status">正在加载转接预设…</div> : <>
        <div className="transfer-bar">
          <div role="group" aria-label="预设筛选">{tabs.map((label, i) => <button key={label}
            aria-pressed={filter === i} onClick={() => setFilter(i)}>{label}<span>{groups[i].length}</span>
          </button>)}</div>
          <label><Search size={16} /><input type="search" value={query} aria-label="搜索预设"
            placeholder="搜索预设、部门或接收人" onChange={e => search(e.target.value)} /></label>
        </div>
        <div className="transfer-list" aria-label="转接预设列表" role="list">
          <div className="transfer-row transfer-labels" aria-hidden>
            <span>顺序</span><span>预设名称</span><span>转接到</span><span>自动指定条件</span>
            <span>启用</span><span>{writable && '操作'}</span>
          </div>
          {results.map(item => {
            const position = items.indexOf(item)
            const valid = availableTransfer(item, contacts)
            const recipients = item.recipients.map(id => names.get(id) ?? '前成员 #' + id).join('、')
            const Target = item.department ? Building2 : UsersRound
            const edit = () => show({ kind: 'edit', item })
            const move = (direction: number) => update({ operation: 'move', id: item.id, direction })
            return <div className="transfer-row" role="listitem" key={item.id} data-paused={!item.enabled}>
              <div className="transfer-order">{String(position + 1).padStart(2, '0')}
                {sorted && writable && items.length > 1 && <div>
                  <IconButton icon={ArrowUp} name={'上移 ' + item.name} disabled={busy || !position} onClick={() => move(-1)} />
                  <IconButton icon={ArrowDown} name={'下移 ' + item.name} disabled={busy || position === items.length - 1}
                    onClick={() => move(1)} />
                </div>}
              </div>
              <div className="transfer-name">
                <span data-team={!!item.department}><Target size={18} /></span>
                <div>
                  <strong title={item.name}>{item.name}</strong>
                  {!valid ? <small className="transfer-invalid"><CircleAlert size={13} />接收人需调整</small> :
                    <small>{item.department ? '部门' : '人员'} · {item.recipients.length} 人</small>}
                </div>
              </div>
              <div className="transfer-target">
                {item.department && <strong>{item.department}</strong>}
                <div title={recipients}>
                  {item.recipients.slice(0, 3).map(id => <Avatar key={id} member={contacts.get(id)} size={22} />)}
                  <span>{recipients}</span>
                </div>
              </div>
              {item.match ? <div className="transfer-rules"><Zap size={15} />
                {conditions(item.match).map((text, i) => <span key={i}>{text}</span>)}
              </div> : <small className="transfer-quick">仅快捷指定</small>}
              <button type="button" className="transfer-switch" aria-label={'启用 ' + item.name} role="switch"
                disabled={!writable || busy || (!valid && !item.enabled)} aria-checked={item.enabled}
                onClick={() => update({ operation: 'toggle', id: item.id }, item.enabled ? '已停用预设' : '已启用预设')} />
              <div className="transfer-actions">{writable && <>
                <IconButton name={'编辑 ' + item.name} icon={Pencil} disabled={busy} onClick={edit} />
                <IconButton name={'删除 ' + item.name} icon={Trash2} disabled={busy} onClick={() => show({ kind: 'delete', item })} />
              </>}</div>
            </div>
          })}
        </div>
        {!results.length && <div className="empty transfer-empty">
          <Route /><strong>{noData ? '暂无转接预设' : '没有匹配的预设'}</strong>
          {noData ? <span>{writable ? '当前项目还没有常用接收人或自动指定规则。' : '当前账号没有指派权限。'}</span> :
            <button className="link" onClick={() => { search(''); setFilter(0) }}>清除筛选</button>}
        </div>}
      </>}
    {dialog?.kind === 'trial' && <TransferTrial items={items} contacts={contacts} close={close} />}
    {writable && (dialog?.kind === 'new' || dialog?.kind === 'edit') && <TransferEditor
      current={dialog.kind === 'edit' ? dialog.item : undefined} items={items} contacts={contacts}
      departments={data?.departments ?? []} error={error} busy={busy} close={close}
      save={fields => update({ operation: 'save', id: dialog.kind === 'edit' ? dialog.item.id : undefined, fields }, '已保存转接预设')} />}
    {writable && dialog?.kind === 'delete' && <Modal small title="删除转接预设" close={close} footer={<>
      <button className="btn" disabled={busy} onClick={close}>取消</button>
      <button className="btn transfer-remove" disabled={busy}
        onClick={() => update({ operation: 'remove', id: dialog.item.id }, '已删除转接预设')}>确认删除</button>
    </>}>
      <p>确定删除「{dialog.item.name}」？已分派的缺陷不受影响。</p>
      {error && <div className="warning" role="alert">{error}</div>}
    </Modal>}
  </section>
}
