import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Building2, ChevronLeft, ChevronRight, ChevronsDownUp, ChevronsUpDown, CornerDownRight, Ellipsis,
  Folder, FolderOpen, FolderPlus, Network, Pencil, Plus, Trash2, UserPlus, UserRoundMinus, UsersRound,
} from 'lucide-react'
import { useBrowse } from '../../core/journey'
import { useApp, type Member } from '../../core/workspace'
import { IconButton, Modal, Popup } from '../../ui/controls'
import { DepartmentPicker } from '../../ui/department-picker'
import { Avatar } from '../../ui/people'
import { SearchForm, SearchInput } from '../../ui/search-form'
import { buildDirectory, matchesPerson, type Department, type Directory, type DirectoryData, type Scope } from './department-directory'
import { DepartmentDialog, type DepartmentDraft } from './department-editor'
import { request } from './session'
import { LoginStatus, UserIdentity } from './user-identity'
import { UserProfile } from './user-profile'
import './user-management.css'
import './department-management.css'

type BrowserProps = {
  model: Directory; scope: Scope; choose: (key: Scope) => void; edit: (draft: DepartmentDraft) => void
}

function DepartmentMenu({ item, edit }: { item: Department; edit: BrowserProps['edit'] }) {
  return <Popup name={'部门菜单：' + item.name} tip="菜单" className="icon-btn dept-menu"
    trigger={<Ellipsis size={18} />} align="right" wide={132}>
    {close => {
      function run(action: 'create' | 'update' | 'delete') {
        close()
        edit(action === 'create' ? { action, parentId: item.id } : { action, item })
      }
      return <div className="dept-actions" onKeyDown={event => {
        if (!(event.target instanceof HTMLButtonElement) || event.altKey || event.ctrlKey || event.metaKey ||
          (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return
        event.preventDefault()
        const buttons = Array.from(event.currentTarget.querySelectorAll('button'))
        const step = event.key === 'ArrowRight' ? 1 : -1
        buttons[(buttons.indexOf(event.target) + step + buttons.length) % buttons.length].focus()
      }}>
        <IconButton name="添加" title="添加下级部门" icon={Plus} onClick={() => run('create')} />
        <IconButton name="编辑" title="编辑部门" icon={Pencil} onClick={() => run('update')} />
        <IconButton name="删除" title="删除部门" icon={Trash2} className="icon-btn dept-remove"
          onClick={() => run('delete')} />
      </div>
    }}
  </Popup>
}

function DepartmentTree({ model, scope, choose, edit, query, search, folded, fold }: BrowserProps & {
  query: string; search: (query: string) => void; folded: number[]; fold: (ids: number[]) => void
}) {
  const { tree, parents, paths, pending, label, count } = model
  const term = query.trim().toLowerCase()
  const matches = tree.filter(({ project }) => project.name.toLowerCase().includes(term))
  const revealed = new Set(matches.flatMap(({ project }) => paths.get(project.id)!))
  const unlisted = [...pending.keys()].filter(key => key.includes(term))
  const active = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!term) active.current?.scrollIntoView({ block: 'nearest' })
  }, [scope, term])
  function entry(id: Scope, depth = 0) {
    const item = typeof id === 'number' && model.byId.get(id)
    const group = typeof id === 'number' && parents.has(id)
    const open = group && (!!term || !folded.includes(id))
    const Icon = id === 0 ? UsersRound : id === -1 ? UserRoundMinus : typeof id === 'string' ? CornerDownRight :
      group ? open ? FolderOpen : Folder : Building2
    const name = label(id)!
    return <div key={typeof id + ':' + id} className="dept-node" data-selected={scope === id}
      style={{ paddingLeft: Math.min(depth, 5) * 15 + 4 }}>
      {group && !term ? <IconButton name={(open ? '收起' : '展开') + name} aria-expanded={open}
        icon={ChevronRight} className="icon-btn dept-toggle"
        onClick={() => fold(open ? [...folded, id] : folded.filter(key => key !== id))} /> :
        typeof id === 'number' && id > 0 && <span className="dept-indent" />}
      <button className="grow" title={name} aria-pressed={scope === id} ref={scope === id ? active : undefined}
        onClick={() => choose(id)}>
        <Icon size={16} /><span className="grow truncate">{name}</span><small>{count(id)}</small>
      </button>
      {item && <DepartmentMenu item={item} edit={edit} />}
    </div>
  }
  return <div className="dept-tree" role="group" aria-label="组织架构">
    <div className="dept-tree-title">
      <h3 className="grow">组织架构</h3>
      {!!parents.size && !term && <IconButton icon={folded.length ? ChevronsUpDown : ChevronsDownUp}
        name={folded.length ? '展开全部部门' : '收起全部部门'}
        onClick={() => fold(folded.length ? [] : [...parents])} />}
    </div>
    <SearchInput className="dept-search" aria-label="搜索部门" placeholder="搜索部门" value={query} onChange={search} />
    <div className="dept-branches">
      {!term && entry(0)}
      {tree.map(({ project: item, depth }) => {
        if (term ? !revealed.has(item.id) : paths.get(item.id)!.some(id => id !== item.id && folded.includes(id))) return null
        return entry(item.id, depth)
      })}
      {!term && !tree.length && <button className="dept-first" onClick={() => edit({ action: 'create' })}>
        <FolderPlus size={17} />创建首个部门
      </button>}
      {!term && <div className="dept-unassigned">{entry(-1)}</div>}
      {!!unlisted.length && <div className="dept-pending"><small>资料中待归档</small>{unlisted.map(key => entry(key))}</div>}
      {term && !matches.length && !unlisted.length && <div role="status" className="empty">未找到相关部门
        <button className="link" onClick={() => search('')}>清空搜索</button>
      </div>}
    </div>
  </div>
}

function Overview({ model, scope, choose, edit }: BrowserProps) {
  const { count, byId, label, paths, people, items } = model
  const item = typeof scope === 'number' && byId.get(scope)
  if (scope === 0) return <div className="dept-metrics">
    <div><i><Network size={21} /></i><span>部门总数<strong>{items.length}</strong></span></div>
    <div><i><UsersRound size={21} /></i><span>成员总数<strong>{count(0)}</strong></span></div>
    <button onClick={() => choose(-1)}><i><UserRoundMinus size={21} /></i>
      <span>未分配成员<strong>{count(-1)}</strong></span><ChevronRight size={15} /></button>
  </div>
  const manager = item && people.find(p => p.member.id === item.managerId)?.member
  return <div className="dept-overview">
    <div className="dept-path">
      <button onClick={() => choose(0)}>全部成员</button>
      {item && paths.get(item.id)!.slice(0, -1).map(id =>
        <span key={id}><ChevronRight size={13} /><button onClick={() => choose(id)}>{label(id)}</button></span>)}
    </div>
    <div className="dept-title">
      <h2>{label(scope)}</h2>
      {item && <>
        <IconButton name="编辑部门" icon={Pencil} onClick={() => edit({ action: 'update', item })} />
        <IconButton name="删除部门" className="icon-btn dept-remove" icon={Trash2} onClick={() => edit({ action: 'delete', item })} />
      </>}
      <div className="grow" />
      {item ? <button className="btn" onClick={() => edit({ action: 'create', parentId: item.id })}>
        <FolderPlus size={16} />新增下级部门
      </button> : typeof scope === 'string' && <button className="btn" onClick={() => edit({ action: 'create', name: label(scope) })}>
        <FolderPlus size={16} />纳入组织架构
      </button>}
    </div>
    {item && <>
      <div className="dept-meta">
        <span><small>负责人</small>{manager ? <><Avatar member={manager} size={20} />{manager.name}</> : '未指定'}</span>
        <span><small>直属成员</small>{people.filter(p => p.scope === scope).length} 人</span>
        <span><small>下级部门</small>{items.filter(d => d.parentId === scope).length} 个</span>
      </div>
      {item.description && <p>{item.description}</p>}
    </>}
  </div>
}

const pageSize = 20
function Members({ model, scope, choose, edit, reload, loading, inspect }: BrowserProps & {
  reload: () => void; loading: boolean; inspect: (member: Member) => void
}) {
  const [query, search] = useState('')
  const [include, includeChildren] = useState(true)
  const [page, jump] = useState(0)
  const [selected, select] = useState<number[]>([])
  const term = query.trim().toLowerCase()
  const item = typeof scope === 'number' && model.byId.get(scope)
  const matches = model.people.filter(p => (scope === 0 || scope === p.scope ||
    (item && include && typeof p.scope === 'number' && model.paths.get(p.scope)?.includes(item.id))) && matchesPerson(p, term))
  const last = Math.max(0, Math.ceil(matches.length / pageSize) - 1)
  const index = Math.min(page, last)
  const rows = matches.slice(index * pageSize, (index + 1) * pageSize)
  const chosen = rows.filter(p => selected.includes(p.member.id))
  const enabled = (person: typeof rows[number]) => model.items.length > 0 || person.scope !== -1
  const eligible = rows.filter(enabled)
  function reset() {
    select([])
    jump(0)
  }
  return <>
    <SearchForm label="部门成员筛选" className="dept-tools compact" onReset={() => { reset(); search(''); includeChildren(true) }}
      refreshLabel="刷新部门和成员" onRefresh={reload} loading={loading}
      extra={item && <button className="btn primary" onClick={() => edit({ action: 'add', item })}>
        <UserPlus size={16} />添加成员
      </button>}>
      <h3>{scope === 0 ? '全部成员' : '部门成员'}<small>{matches.length}</small></h3>
      {item && model.parents.has(item.id) && <label className="dept-include">
        <input type="checkbox" checked={include} onChange={e => { reset(); includeChildren(e.target.checked) }} />包含下级
      </label>}
      <div className="grow" />
      <SearchInput className="dept-search" aria-label="搜索部门成员" placeholder="姓名、账号、职位或部门"
        value={query} onChange={value => { reset(); search(value) }} />
    </SearchForm>
    {!!chosen.length && <div className="dept-batch">
      <span>已选 {chosen.length} 人</span>
      <button className="link" onClick={() => select([])}>取消选择</button>
      <button className="btn chosen" onClick={() => edit({ action: 'assign', people: chosen })}>批量调整部门</button>
    </div>}
    <div className="dept-table" role="table" aria-label="部门成员">
      <div role="row" className="dept-columns">
        <div role="columnheader"><input type="checkbox" aria-label="选择本页成员"
          checked={!!eligible.length && chosen.length === eligible.length} disabled={!eligible.length}
          ref={el => { if (el) el.indeterminate = !!chosen.length && chosen.length < eligible.length }}
          onChange={e => select(e.target.checked ? eligible.map(p => p.member.id) : [])} /></div>
        {['成员 / 登录账号', '所属部门', '职位', '角色', '账号状态', '操作'].map(title =>
          <span key={title} role="columnheader">{title}</span>)}
      </div>
      {rows.map(person => {
        const { account, member } = person
        const checked = selected.includes(member.id)
        const role = member.roleName ?? member.role
        return <div role="row" key={member.id} data-checked={checked}>
          <div role="cell"><input type="checkbox" checked={checked} disabled={!enabled(person)} aria-label={'选择' + member.name}
            onChange={e => select(e.target.checked ? [...selected, member.id] : selected.filter(id => id !== member.id))} /></div>
          <div role="cell"><UserIdentity member={member} account={account} size={34} inspect={() => inspect(member)} /></div>
          <div role="cell">{account.department ?
            <button className="dept-affiliation" title={account.department} onClick={() => choose(person.scope)}>
              <span className="truncate">{model.label(person.scope)}</span>
            </button> : <span className="dim">未分配</span>}</div>
          <div role="cell" className="truncate" title={account.position}>{account.position || '–'}</div>
          <div role="cell" className="truncate" title={role}>{role}</div>
          <div role="cell"><LoginStatus disabled={account.disabled} /></div>
          <div role="cell"><button className="link" disabled={!enabled(person)}
            onClick={() => edit({ action: 'assign', people: [person] })}>调整部门</button></div>
        </div>
      })}
    </div>
    {!matches.length && <div className="empty" role="status"><UsersRound />
      {term ? '没有匹配的成员' : scope === -1 ? '所有成员均已填写部门' : '暂无成员'}
      {term && <button className="link" onClick={() => search('')}>清空搜索</button>}
    </div>}
    {last > 0 && <div className="dept-pages">
      <span>共 {matches.length} 人</span>
      <IconButton name="上一页" icon={ChevronLeft} disabled={!index} onClick={() => { select([]); jump(index - 1) }} />
      {index + 1} / {last + 1}
      <IconButton name="下一页" icon={ChevronRight} disabled={index === last} onClick={() => { select([]); jump(index + 1) }} />
    </div>}
  </>
}

export default function DepartmentManagement() {
  const { directory, toast, refresh } = useApp()
  const [data, setData] = useState<DirectoryData>()
  const [revision, reload] = useState(0)
  const [loading, load] = useState(true)
  const [error, report] = useState(false)
  const [selected, select] = useBrowse<Scope>('department', 0)
  const [folded, fold] = useBrowse<number[]>('folded', [])
  const [query, search] = useState('')
  const [draft, edit] = useState<DepartmentDraft>()
  const [profile, inspect] = useState<Member>()
  const model = useMemo(() => data && buildDirectory(data, directory), [data, directory])
  useEffect(() => {
    if (draft || profile) return
    const controller = new AbortController()
    const { signal } = controller
    load(true)
    report(false)
    request('admin/departments', undefined, AbortSignal.any([signal, AbortSignal.timeout(15000)]))
      .then(result => { if (!signal.aborted) setData(result) })
      .catch(() => { if (!signal.aborted) report(true) })
      .finally(() => { if (!signal.aborted) load(false) })
    const focus = () => reload(n => n + 1)
    window.addEventListener('focus', focus)
    return () => {
      controller.abort()
      window.removeEventListener('focus', focus)
    }
  }, [revision, directory, draft, profile])
  const scope = model?.label(selected) ? selected : 0
  function choose(key: Scope) {
    select(key)
    if (typeof key === 'number') fold(folded.filter(id => !model?.paths.get(key)?.includes(id)))
  }
  const retry = () => { reload(n => n + 1); void refresh() }
  const props = { scope, choose, edit }
  return <section className="dept-management">
    <div className="heading">
      <h1 className="grow">部门管理</h1>
      <button className="btn primary" disabled={!model} onClick={() => edit({ action: 'create' })}>
        <Plus size={17} />新增部门
      </button>
    </div>
    {error && <div className="user-error" role="alert">部门信息加载失败 <button className="link" onClick={retry}>重新加载</button></div>}
    {!model && loading && <div className="empty" role="status">正在加载部门和成员…</div>}
    {model && <div className="dept-layout">
      <DepartmentTree {...props} model={model} query={query} search={search} folded={folded} fold={fold} />
      <div className="dept-content">
        <div className="dept-switch">
          <DepartmentPicker<Scope> label="切换部门" value={scope} onChange={choose} options={[
            { value: 0, name: '全部成员', kind: 'all', detail: model.count(0) + ' 人' },
            ...model.choices,
            { value: -1, name: '未分配', kind: 'unassigned', detail: model.count(-1) + ' 人' },
            ...Array.from(model.pending, ([value, name]) => ({ value, name, kind: 'pending' as const, detail: '待归档' })),
          ]} />
        </div>
        <Overview {...props} model={model} />
        <Members key={JSON.stringify([scope, data?.rev])} {...props} model={model} inspect={inspect} loading={loading} reload={retry} />
      </div>
      {profile && <Modal title="用户资料" close={() => inspect(undefined)}><UserProfile member={profile} /></Modal>}
      {draft && <DepartmentDialog model={model} draft={draft} close={() => edit(undefined)} saved={result => {
        edit(undefined)
        setData(result)
        toast({ create: '部门已新增', update: '部门已更新', delete: '部门已删除',
          add: '成员已添加', assign: '成员部门已调整' }[draft.action])
        if ((draft.action === 'delete' || draft.action === 'update') && draft.item.id !== scope) return
        search('')
        if (draft.action === 'delete') choose(draft.item.parentId ?? 0)
        else if (draft.action !== 'assign') {
          select(result.id)
          fold([])
        }
      }} />}
    </div>}
  </section>
}
