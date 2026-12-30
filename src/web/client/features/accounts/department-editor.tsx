import { useState } from 'react'
import { ArrowRight, Trash2, UserPlus } from 'lucide-react'
import { projectTree } from '../../../../shared/project-tree.mjs'
import { canDiscard, usePageGuard, useSubmission } from '../../core/draft-guard'
import { useApp } from '../../core/workspace'
import { Modal } from '../../ui/controls'
import { SearchInput } from '../../ui/search-form'
import { matchesPerson, type Department, type Directory, type DirectoryData, type Person } from './department-directory'
import { request } from './session'
import { UserIdentity } from './user-identity'

type Edit = { action: 'create'; name?: string; parentId?: number } |
  { action: 'update' | 'delete'; item: Department }
type Move = { action: 'assign'; people: Person[] } | { action: 'add'; item: Department }
export type DepartmentDraft = Edit | Move
type Props = {
  model: Directory; close: () => void
  saved: (result: DirectoryData & { id: number }) => void
}

function useSave({ model, close, saved }: Props, modified: boolean) {
  const { user } = useApp()
  const [busy, run] = useSubmission()
  const [error, report] = useState('')
  usePageGuard({ busy, modified })
  function dismiss() {
    if (canDiscard({ busy, modified })) close()
  }
  function save(change: object) {
    return run(async () => {
      report('')
      try {
        saved(await request('admin/departments', { ...change, actor: user.id, rev: model.rev }))
      } catch (e) {
        report((e as Error).message)
      }
    })
  }
  return { busy, dismiss, save, error }
}

function options(model: Directory, exclude?: number) {
  return (exclude ? projectTree(model.items, exclude) : model.tree).map(({ project, depth }) =>
    <option key={project.id} value={project.id}>{'　'.repeat(Math.min(depth, 8))}{project.name}</option>)
}

function DepartmentEditor({ draft, ...props }: Props & { draft: Edit }) {
  const { model } = props
  const { action } = draft
  const base = draft.action === 'create' ? undefined : draft.item
  const initialParent = draft.action === 'create' ? draft.parentId : draft.item.parentId
  const removing = action === 'delete'
  const [name, rename] = useState(draft.action === 'create' ? draft.name ?? '' : draft.item.name)
  const [parent, setParent] = useState(initialParent ?? 0)
  const [manager, setManager] = useState(base?.managerId ?? 0)
  const [description, describe] = useState(base?.description ?? '')
  const modified = name.trim() !== (base?.name ?? '') || description.trim() !== (base?.description ?? '') ||
    parent !== (initialParent ?? 0) || manager !== (base?.managerId ?? 0)
  const { busy, dismiss, save, error } = useSave(props, modified && !(draft.action === 'create' &&
    draft.name === name && !parent && !manager && !description))
  const key = name.trim().toLowerCase()
  const duplicate = model.items.some(item => item.id !== base?.id && item.name.toLowerCase() === key)
  const members = base && model.people.filter(p => p.scope === base.id).length
  const children = base && model.items.filter(item => item.parentId === base.id).length
  const blocked = !!(members || children)
  const disabled = busy || (removing ? blocked : !modified || !key || duplicate)
  const title = removing ? '删除部门' : base ? '编辑部门' : initialParent ? '新增下级部门' : '新增部门'
  return <Modal title={title} small close={dismiss} footer={<>
    <button className="btn" disabled={busy} onClick={dismiss}>取消</button>
    <button className={removing ? 'btn user-danger' : 'btn primary'} disabled={disabled} form="dept-editor">
      {removing ? <><Trash2 size={15} />确认删除</> : '保存部门'}
    </button>
  </>}>
    <form id="dept-editor" className="dept-form" onSubmit={event => {
      event.preventDefault()
      if (!disabled) void save(removing ? { action, id: base?.id } : {
        action, id: base?.id, name, description, parentId: parent || undefined, managerId: manager || undefined,
      })
    }}>
      {removing ? blocked ?
        <p role="alert">「{base?.name}」仍有 {children} 个下级部门、{members} 名直属成员，请先完成转移再删除。</p> :
        <p>确定删除「{base?.name}」吗？删除后无法恢复。</p> : <>
        <label className="field">部门名称
          <input autoFocus required maxLength={40} disabled={busy} value={name} placeholder="请输入部门名称"
            aria-invalid={duplicate} onChange={e => rename(e.target.value)} />
        </label>
        {duplicate && <p role="alert">部门名称已存在</p>}
        {!duplicate && !!model.count(key) && <p className="dept-note">已有 {model.count(key)} 名成员填写了该部门，保存后将一并纳入。</p>}
        {base && name.trim() !== base.name && !!members &&
          <p className="dept-note">改名将同步更新 {members} 名直属成员的用户资料。</p>}
        <label className="field">上级部门
          <select value={parent} disabled={busy} onChange={e => setParent(+e.target.value)}>
            <option value={0}>无（一级部门）</option>{options(model, base?.id)}
          </select>
        </label>
        <label className="field">部门负责人
          <select value={manager} disabled={busy} onChange={e => setManager(+e.target.value)}>
            <option value={0}>暂不指定</option>
            {model.people.filter(p => !p.account.disabled || p.member.id === base?.managerId).map(({ member, account }) =>
              <option key={member.id} value={member.id}>{member.name} · {account.login}{account.disabled && '（已停用）'}</option>)}
          </select>
        </label>
        <label className="field">部门说明
          <textarea rows={3} disabled={busy} maxLength={200} placeholder="选填，填写职责或工作范围"
            value={description} onChange={e => describe(e.target.value)} />
        </label>
      </>}
      {error && <p role="alert">{error}</p>}
    </form>
  </Modal>
}

function MemberEditor({ draft, ...props }: Props & { draft: Move }) {
  const { model } = props
  const adding = draft.action === 'add'
  const [target, setTarget] = useState(adding ? draft.item.id : -1)
  const [selected, setSelected] = useState<number[]>([])
  const [query, search] = useState('')
  const { busy, dismiss, save, error } = useSave(props, adding ? !!selected.length : target !== -1)
  const term = query.trim().toLowerCase()
  const people = adding ? model.people.filter(p => selected.includes(p.member.id)) : draft.people
  const changes = people.filter(p => p.scope !== (target || -1))
  const choices = adding ? model.people.filter(p => p.scope !== target && matchesPerson(p, term)) : people
  const disabled = busy || target < 0 || !changes.length
  const title = adding ? '添加成员' : '调整部门'
  return <Modal small title={title} close={dismiss} footer={<>
    <button className="btn" disabled={busy} onClick={dismiss}>取消</button>
    <button className="btn primary" disabled={disabled} onClick={() => void save({
      action: 'assign', id: target, members: changes.map(({ account: { id, rev } }) => ({ id, rev })),
    })}>{adding ? <><UserPlus size={15} />确认添加</> : '确认调整'}</button>
  </>}>
    <div className="dept-form">
      {adding && <>
        <div className="dept-destination"><ArrowRight size={16} />{draft.item.name}</div>
        <SearchInput className="dept-search" aria-label="搜索可添加成员" placeholder="搜索姓名、账号、职位或部门"
          value={query} onChange={search} />
      </>}
      <div className="dept-choices" role="group" aria-label={adding ? '可添加成员' : '已选成员'}>
        {choices.map(({ member, account }) => <label key={member.id}>
          {adding && <input type="checkbox" aria-label={member.name} disabled={busy}
            checked={selected.includes(member.id)} onChange={e => setSelected(e.target.checked ?
              [...selected, member.id] : selected.filter(id => id !== member.id))} />}
          <UserIdentity member={member} account={account} size={32} picker />
          <span className="truncate" title={account.department}>{account.department || '未分配'}</span>
        </label>)}
        {!choices.length && <div className="empty">{term ? '没有匹配的成员' : '暂无可添加成员'}</div>}
      </div>
      {!adding && <label className="field">目标部门
        <select value={target} disabled={busy} onChange={e => setTarget(+e.target.value)}>
          <option disabled value={-1}>请选择目标部门</option>
          {options(model)}
          <option value={0}>未分配（移出部门）</option>
        </select>
      </label>}
      <p className="dept-note" aria-live="polite">{adding ? '已选 ' + people.length + ' 人' :
        target < 0 ? '共 ' + people.length + ' 人' : '将调整 ' + changes.length + ' 人'}，同步更新用户资料，项目权限不变。</p>
      {error && <p role="alert">{error}</p>}
    </div>
  </Modal>
}

export function DepartmentDialog({ draft, ...props }: Props & { draft: DepartmentDraft }) {
  return draft.action === 'assign' || draft.action === 'add' ? <MemberEditor draft={draft} {...props} /> :
    <DepartmentEditor draft={draft} {...props} />
}
