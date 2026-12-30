import { useMemo, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import {
  Archive, ArchiveRestore, Check, ChevronDown, ChevronRight, Pencil, Plus, Search, Tags, X,
} from 'lucide-react'
import {
  historical, tagDescriptionLimit, tagError, tagGroups, tagNameLimit, tagPage, tagScope, tagsFor,
} from '../../../../shared/issue-tags.mjs'
import type { IssueTag, TagFields } from '../../../../shared/workspace-types'
import { canChange } from '../../../../shared/permissions.mjs'
import { useApp } from '../../core/workspace'
import { useBrowse } from '../../core/journey'
import { useSubmission } from '../../core/draft-guard'
import { IconButton, Modal, SelectionGroup } from '../../ui/controls'
import { SearchForm } from '../../ui/search-form'
import './catalog-tools.css'
import './tag-management.css'

export const tagManagement = '标签管理'
const colors = [
  ['蓝色', '#3568df'], ['湖蓝', '#1681ce'], ['青色', '#008799'], ['绿色', '#098664'],
  ['橙色', '#c7780e'], ['朱红', '#d45736'], ['红色', '#cf4058'], ['玫红', '#b44289'],
  ['紫色', '#7856ce'], ['灰色', '#64748b'],
]
const tone = (color: string) => ({ '--tag-color': color }) as CSSProperties

function TagBadge({ tag }: { tag: TagFields }) {
  return <span className="tag-badge" style={tone(tag.color)} title={tag.name}>
    <i /><span className="truncate">{tag.name}</span>
  </span>
}

export function TagField({ tags, value, original = [], unavailable, disabled, onChange }: {
  tags: IssueTag[]; value: number[]; original?: number[]; unavailable: number[]
  disabled: boolean; onChange: (ids: number[]) => void
}) {
  const [managing, manage] = useState(false)
  const groups = tagGroups(tags)
  const previous = tags.filter((t) => historical(t) && (value.includes(t.id) || original.includes(t.id)))
  function choice(tag: IssueTag) {
    const { id, name, color, description } = tag
    const selected = value.includes(id)
    return <button type="button" key={id} title={description || name} style={tone(color)} className="tag-choice"
      disabled={disabled} aria-pressed={selected}
      onClick={() => onChange(selected ? value.filter((v) => v !== id) : [...value, id])}>
      <i>{selected && <Check size={11} strokeWidth={3} />}</i>
      <span>{name}</span>
    </button>
  }
  return <div className="field tag-field" role="group" aria-label="标签">
    <div className="tag-field-head">标签
      {!!value.length && <small>已选 {value.length}</small>}
      <span className="grow" />
      <button className="link" type="button" disabled={disabled} onClick={() => manage(true)}>
        <Tags size={15} />{tagManagement}
      </button>
    </div>
    <div className="tag-choices">
      {groups.map(({ root, children }) => !children.length ? choice(root) :
        <div key={root.id} className="tag-branch">
          {choice(root)}
          <ChevronRight size={15} aria-hidden />
          <div>{children.map(choice)}</div>
        </div>)}
      {!groups.length && <small>暂无可用标签</small>}
      {!!previous.length && <div className="tag-history"><small>历史标签</small>{previous.map(choice)}</div>}
    </div>
    {!!unavailable.length && <div role="alert">部分标签已归档或不可用。
      <button type="button" className="link" disabled={disabled}
        onClick={() => onChange(value.filter((id) => !unavailable.includes(id)))}>移除不可用标签</button>
    </div>}
    {managing && createPortal(<Modal title={tagManagement} close={() => manage(false)}>
      <TagManagement embedded />
    </Modal>, document.body)}
  </div>
}

type Task = { action: 'save'; tag?: IssueTag; parentId?: number } |
  { action: 'archive' | 'restore'; tag: IssueTag }

function TagDialog({ task, close, count }: {
  task: Task; close: (saved?: boolean) => void; count: number
}) {
  const { project, change } = useApp()
  const { action, tag } = task
  const tags = tagsFor(project.tagCatalog)
  const [rev] = useState(project.tagCatalog?.rev ?? 0)
  const [busy, submit] = useSubmission()
  const [draft, set] = useState<TagFields>(() => ({
    name: tag?.name ?? '', description: tag?.description ?? '', color: tag?.color ?? colors[0][1],
    parentId: tag?.parentId ?? (task.action === 'save' ? task.parentId : undefined),
  }))
  const title = action === 'archive' ? '归档标签' : action === 'restore' ? '恢复标签' :
    tag ? '编辑标签' : task.action === 'save' && task.parentId !== undefined ? '新建子标签' : '新建标签'
  const hasChildren = !!tag && tags.some((t) => t.parentId === tag.id)
  const stale = rev !== (project.tagCatalog?.rev ?? 0)
  const error = stale ? '标签目录已更新，请关闭后重新打开。' :
    action === 'save' ? tagError(draft, tags, tag?.id) :
    action === 'archive' && tags.some((t) => !t.archived && t.parentId === tag.id) ? '请先移动或归档子标签。' :
    action === 'restore' && tag.parentId !== undefined && tags[tag.parentId].archived ?
      '请先恢复上级标签「' + tags[tag.parentId].name + '」。' : ''
  function save() {
    if (error || busy) return
    submit(async () => {
      const result = action === 'save'
        ? await change({ kind: 'tag', action, id: tag?.id, rev, fields: draft }, tag ? '标签已更新' : '已新建标签')
        : await change({ kind: 'tag', action, id: tag.id, rev }, action === 'archive' ? '标签已归档' : '标签已恢复')
      if (result !== undefined) close(true)
    })
  }
  const cancel = () => { if (!busy) close() }
  return <Modal small title={title} close={cancel} footer={<>
    <button className="btn" disabled={busy} onClick={cancel}>取消</button>
    <button className="btn primary" disabled={busy || !!error} onClick={save}>
      {action === 'save' ? '保存' : action === 'archive' ? '确认归档' : '确认恢复'}
    </button>
  </>}>
    {action === 'save' ? <form className="tag-form" onSubmit={(e) => { e.preventDefault(); save() }}>
      <label className="field">标签名称 <em aria-hidden>*</em>
        <input autoFocus aria-label="标签名称" required maxLength={tagNameLimit} value={draft.name}
          placeholder="输入标签名称" disabled={busy} onChange={(e) => set({ ...draft, name: e.target.value })} />
      </label>
      <label className="field">上级标签
        <select aria-label="上级标签" value={draft.parentId ?? ''} disabled={busy || hasChildren}
          onChange={(e) => set({ ...draft, parentId: e.target.value ? Number(e.target.value) : undefined })}>
          <option value="">无（一级标签）</option>
          {tagGroups(tags).map(({ root }) => root.id !== tag?.id &&
            <option value={root.id} key={root.id}>{root.name}</option>)}
        </select>
      </label>
      <div className="field" role="group" aria-label="标签颜色">
        <div className="tag-sample">标签颜色<TagBadge tag={{ ...draft, name: draft.name.trim() || '标签预览' }} /></div>
        <div className="tag-palette">{colors.map(([name, color]) =>
          <button type="button" key={color} disabled={busy} title={name} aria-label={name}
            style={tone(color)} aria-pressed={draft.color === color} onClick={() => set({ ...draft, color })}>
            {draft.color === color && <Check size={16} strokeWidth={2.5} />}
          </button>)}</div>
      </div>
      <label className="field">标签说明
        <input maxLength={tagDescriptionLimit} value={draft.description} placeholder="选填" disabled={busy}
          onChange={(e) => set({ ...draft, description: e.target.value })} />
      </label>
      <button type="submit" hidden disabled={busy || !!error} />
    </form> : <>
      <TagBadge tag={tag} />
      <p>{action === 'archive' ?
        '归档后，新建缺陷时将不再显示此标签。已关联的 ' + count + ' 条缺陷和筛选记录将保留。' :
        '恢复后，成员可以在新建和编辑缺陷时再次选择此标签。'}</p>
    </>}
    {!!error && (stale || action !== 'save' || !!draft.name) && <div role="alert" className="tag-error">{error}</div>}
  </Modal>
}

export function TagManagement({ embedded = false }: { embedded?: boolean }) {
  const { project, user, issues, go } = useApp()
  const writable = canChange(user, 'tag')
  const [query, search] = useBrowse('tagQuery', '')
  const [archived, showArchived] = useBrowse('tagArchived', false)
  const [collapsed, collapse] = useBrowse<number[]>('tagCollapsed', [])
  const [task, edit] = useState<Task>()
  const tags = useMemo(() => tagsFor(project.tagCatalog), [project.tagCatalog])
  const counts = useMemo(() => {
    const totals = tags.map(() => 0)
    for (const i of issues) {
      for (const id of tagScope(tags, i.tags)) totals[id]++
    }
    return totals
  }, [tags, issues])
  const q = query.trim().toLowerCase()
  const matches = (tag: IssueTag) => (tag.name + ' ' + tag.description).toLowerCase().includes(q)
  const groups = tagGroups(tags)
  const inactive = tags.filter((t) => t.archived)
  const rows = archived ? inactive.filter(matches).map((root) => ({ root, children: [] })) :
    groups.map(({ root, children }) => ({ root, children: matches(root) ? children : children.filter(matches) }))
      .filter(({ root, children }) => matches(root) || children.length)
  const create = writable && <button className="btn primary" onClick={() => edit({ action: 'save' })}>
    <Plus size={17} />新建标签
  </button>
  function row(tag: IssueTag, children = 0, child = false) {
    const { id, name } = tag
    const folded = !q && collapsed.includes(id)
    const count = counts[id]
    return <div className={'tag-row' + (child ? ' child' : '')} key={id} role="row">
      <div role="cell" className="tag-tree">
        {children && !q ? <IconButton icon={folded ? ChevronRight : ChevronDown} aria-expanded={!folded}
          name={(folded ? '展开 ' : '收起 ') + name} onClick={() => collapse(folded ?
            collapsed.filter((v) => v !== id) : [...collapsed, id])} /> : <span className="tag-indent" />}
        <TagBadge tag={tag} />
        {!!children && <small>{children}</small>}
      </div>
      <div role="cell" className="tag-description">{tag.description || '未填写'}</div>
      <div role="cell" className="tag-usage">
        {count && !embedded ? <button className="link" aria-label={'查看关联缺陷 ' + name}
          onClick={() => go(tagPage(id), { tag: id })}>{count}<ChevronRight size={13} /></button> : count}
      </div>
      {writable && <div role="cell" className="tag-actions">
        {archived ? <IconButton name={'恢复 ' + name} icon={ArchiveRestore} onClick={() => edit({ action: 'restore', tag })} /> :
          <>
            {!child && <IconButton name={'新建子标签 ' + name} icon={Plus}
              onClick={() => edit({ action: 'save', parentId: id })} />}
            <IconButton name={'编辑 ' + name} icon={Pencil} onClick={() => edit({ action: 'save', tag })} />
            <IconButton name={'归档 ' + name} icon={Archive} onClick={() => edit({ action: 'archive', tag })} />
          </>}
      </div>}
    </div>
  }
  return <section className={'tag-management' + (embedded ? ' embedded' : '')}>
    <SearchForm className="catalog-tools" label="标签筛选" extra={create}
      onReset={() => { search(''); showArchived(false) }}>
      <SelectionGroup className="catalog-scopes" aria-label="标签状态">
        {[false, true].map((flag) => <button key={String(flag)} aria-pressed={archived === flag}
          onClick={() => { showArchived(flag); search('') }}>
          {flag ? '已归档' : '使用中'}<small>{flag ? inactive.length : tags.filter((t) => !historical(t)).length}</small>
        </button>)}
      </SelectionGroup>
      <div className="catalog-search">
        <Search size={16} />
        <input placeholder="搜索标签名称或说明" aria-label="搜索标签" value={query} onChange={(e) => search(e.target.value)} />
        {query && <IconButton name="清空搜索" icon={X} onClick={() => search('')} />}
      </div>
    </SearchForm>
    <div role="table" className="tag-table" aria-label="项目标签">
      <div role="row" className="tag-row tag-head">
        <span role="columnheader">标签名称</span>
        <span role="columnheader" className="tag-description">说明</span>
        <span role="columnheader" className="tag-usage">关联缺陷</span>
        {writable && <span role="columnheader" className="tag-actions">操作</span>}
      </div>
      {rows.map(({ root, children }) => <div key={root.id} role="rowgroup">
        {row(root, children.length)}
        {(q || !collapsed.includes(root.id)) && children.map((t) => row(t, 0, true))}
      </div>)}
    </div>
    {!rows.length && <div className="empty"><Tags />{q ? '没有匹配的标签' : archived ? '暂无已归档标签' : '暂无可用标签'}</div>}
    {task && writable && createPortal(<TagDialog task={task} count={task.tag ? counts[task.tag.id] : 0}
      close={(saved) => {
        if (saved) {
          search('')
          if (task.action === 'save') { showArchived(false); collapse([]) }
        }
        edit(undefined)
      }} />, document.body)}
  </section>
}
