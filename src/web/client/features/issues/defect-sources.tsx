import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft, ArrowDownWideNarrow, ArrowUpNarrowWide, Bug, CalendarDays, Check, ChevronRight, FilePenLine,
  FileSearch, Headset, Link2, Pencil, Plus, Unlink,
} from 'lucide-react'
import { sourceKey, sourceStatuses, sourceTypes } from '../../../../shared/defect-sources.mjs'
import { canCreateIssue, canIssue, issueScope } from '../../../../shared/permissions.mjs'
import { issueKey } from '../../../../shared/workspace.mjs'
import type { DefectSource, SourceType } from '../../../../shared/workspace-types'
import { useBrowse } from '../../core/journey'
import { stamp } from '../../core/time'
import { useApp, type Issue } from '../../core/workspace'
import { IconButton, SelectionGroup } from '../../ui/controls'
import { Priority, Status } from '../../ui/issue-fields'
import { IssueOwners, memberTitle, Person } from '../../ui/people'
import { SearchForm, SearchInput } from '../../ui/search-form'
import { Editor } from './editor'
import { SourceForm, SourceLinks } from './source-dialogs'
import './defect-sources.css'

type Dialog = { kind: 'form'; source?: DefectSource } | { kind: 'create'; source: DefectSource } |
  { kind: 'links'; source: DefectSource; remove?: Issue }

function SourceStatus({ item }: { item: DefectSource }) {
  return <span className="source-state" data-state={item.status}>
    <span className="source-dot" />{item.status}
  </span>
}

function SourceDetail({ item, linked, show, back }: {
  item: DefectSource; linked: Issue[]; show: (next: Dialog) => void; back: () => void
}) {
  const { user, project, open, directory } = useApp()
  const labels = sourceTypes[item.type]
  const Icon = item.type === 'design' ? FilePenLine : Headset
  const author = directory.find(member => member.id === item.reporter)
  const done = linked.filter(i => i.state === 3).length
  const canLink = issueScope(user, 'edit', project.id) !== 'none'
  return <article className="source-detail" aria-label={labels.name + '详情'}>
    <div className="source-detail-top">
      <button className="link source-list-back" onClick={back}><ArrowLeft size={16} />返回列表</button>
      <span className="source-code"><Icon size={16} />{sourceKey(item)}</span>
      <SourceStatus item={item} />
      <span className="grow" />
      {canIssue(user, 'edit', { ...item, project: project.id }) &&
        <button className="btn" onClick={() => show({ kind: 'form', source: item })}><Pencil size={14} />编辑</button>}
    </div>
    <h2>{item.title}</h2>
    <dl className="source-info">
      <div><dt>{labels.subject}</dt><dd>{item.subject || '未填写'}</dd></div>
      <div><dt>负责人</dt><dd><Person id={item.owner} size={22} /></dd></div>
      <div><dt>{labels.reference}</dt><dd>{item.reference || '未填写'}</dd></div>
      <div><dt>{labels.date}</dt><dd>{item.date}</dd></div>
    </dl>
    <h3>{labels.detail}</h3>
    <p className="source-description">{item.detail || <span className="dim">暂无{labels.detail}</span>}</p>
    <small className="source-audit" title={author?.login}>{author?.name ?? '前成员'} 登记于 {stamp(item.created)}
      {item.rev > 1 && ' · 更新于 ' + stamp(item.updated)}</small>
    <div className="source-relations">
      <h3>关联缺陷 <span>{linked.length}</span></h3>
      <div className="source-actions">
        {canLink && <button className="btn" onClick={() => show({ kind: 'links', source: item })}>
          <Link2 size={16} />关联已有缺陷
        </button>}
        {canCreateIssue(user, project) && <button className="btn chosen" onClick={() => show({ kind: 'create', source: item })}>
          <Plus size={16} />新建缺陷
        </button>}
      </div>
    </div>
    {linked.length ? <>
      <div className="source-progress">
        <span><Check size={14} />已完成 {done} / {linked.length}</span>
        <progress value={done} max={linked.length} aria-label="缺陷完成进度" />
      </div>
      {linked.map(i => <div className="source-issue" key={i.id}>
        <button className="source-open" data-review-id={i.id}
          onClick={() => open(i.id, { order: linked.map(row => row.id) })}>
          <span className="dim">{issueKey(i.id)}</span><Priority value={i.priority} />
          <strong className="truncate" title={i.title}>{i.title}</strong>
          <IssueOwners issue={i} size={20} /><Status value={i.state} /><ChevronRight size={15} />
        </button>
        {canIssue(user, 'edit', i) && <IconButton name={'解除关联 ' + issueKey(i.id)} icon={Unlink}
          onClick={() => show({ kind: 'links', source: item, remove: i })} />}
      </div>)}
    </> : <div className="empty source-no-links"><Link2 />暂无关联缺陷</div>}
  </article>
}

export default function DefectSources({ type, title }: { type: SourceType; title: string }) {
  const { project, issues, user, members } = useApp()
  const labels = sourceTypes[type]
  const Icon = type === 'design' ? FilePenLine : Headset
  const [dialog, show] = useState<Dialog>()
  const [id, select] = useBrowse<number | undefined>('sourceId', undefined)
  const [query, search] = useBrowse('sourceQuery', '')
  const [state, filter] = useBrowse('sourceStatus', '')
  const [owner, setOwner] = useBrowse('sourceOwner', 0)
  const [relation, setRelation] = useBrowse('sourceLinks', '')
  const [ascending, sort] = useBrowse('sourceOrder', false)
  const list = useRef<HTMLDivElement>(null)
  const links = useMemo(() => {
    const result = new Map<number, Issue[]>()
    for (const issue of issues) for (const key of issue.sourceIds ?? []) {
      const group = result.get(key) ?? []
      group.push(issue)
      result.set(key, group)
    }
    return result
  }, [issues])
  const all = (project.defectSources ?? []).filter(item => item.type === type)
  const keyword = query.trim().toLowerCase()
  const matched = all.filter(item => {
    const group = links.get(item.id)
    return (!owner || owner === item.owner) &&
      (!relation || (relation === 'linked' ? !!group : relation === 'unlinked' ? !group : group?.some(i => i.state !== 3))) &&
      (!keyword || [sourceKey(item), item.title, item.subject, item.reference, item.detail]
        .some(text => text.toLowerCase().includes(keyword)) || group?.some(i => issueKey(i.id).toLowerCase().includes(keyword)))
  })
  const rows = matched.filter(item => !state || state === item.status)
    .sort((a, b) => (ascending ? 1 : -1) * (a.date.localeCompare(b.date) || a.id - b.id))
  const selected = rows.find(row => row.id === id)
  const current = selected ?? rows[0]
  const register = canIssue(user, 'create', { reporter: user.id, project: project.id })
  useLayoutEffect(() => {
    list.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' })
  }, [current?.id, ascending])
  function reset() {
    search('')
    filter('')
    setOwner(0)
    setRelation('')
    select(undefined)
  }
  function saved(id: number) {
    show(undefined)
    reset()
    select(id)
  }
  const close = () => show(undefined)
  return <section className="source-page" data-type={type} data-detail={!!selected}>
    <div className="heading">
      <h1>{title}</h1><span className="grow" />
      {register && <button className="btn primary" onClick={() => show({ kind: 'form' })}>
        <Plus size={17} />登记{labels.name}
      </button>}
    </div>
    <SelectionGroup className="tabs source-tabs" aria-label="来源状态">
      {['', ...sourceStatuses].map(value =>
        <button key={value} className={state === value ? 'active' : ''} aria-pressed={state === value}
          onClick={() => { filter(value); select(undefined) }}>
          {value || '全部'}<span aria-hidden>{value ? matched.filter(item => item.status === value).length : matched.length}</span>
        </button>)}
    </SelectionGroup>
    <SearchForm className="source-filters" label="来源筛选" onReset={reset}>
      <SearchInput value={query} onChange={search} className="source-search" aria-label="搜索来源"
        placeholder={'搜索标题、单号、' + labels.subject + '或缺陷编号'} />
      <select className="btn" aria-label="筛选负责人" value={owner} onChange={e => setOwner(+e.target.value)}>
        <option value={0}>全部负责人</option>
        {members.map(member => <option key={member.id} value={member.id}>{memberTitle(member)}</option>)}
      </select>
      <select className="btn" aria-label="关联状态" value={relation} onChange={e => setRelation(e.target.value)}>
        <option value="">全部关联状态</option><option value="unlinked">未关联缺陷</option>
        <option value="linked">已关联缺陷</option><option value="open">有未完成缺陷</option>
      </select>
    </SearchForm>
    {current ? <div className="source-workbench">
      <div className="source-index">
        <div className="source-index-header">
          <strong>{labels.name}记录</strong><span>共 {rows.length} 条</span>
          <button title={ascending ? '按日期降序' : '按日期升序'} onClick={() => sort(!ascending)}>
            {ascending ? <ArrowUpNarrowWide size={15} /> : <ArrowDownWideNarrow size={15} />}{ascending ? '最早' : '最新'}
          </button>
        </div>
        <div ref={list} className="source-rows">
          {rows.map(item => <button key={item.id} aria-pressed={current.id === item.id}
            className="source-row" onClick={() => select(item.id)}>
            <span><span className="source-code"><Icon size={14} />{sourceKey(item)}</span>
              <SourceStatus item={item} /><span className="grow" /><CalendarDays size={13} />{item.date}</span>
            <strong className="truncate" title={item.title}>{item.title}</strong>
            <span><span className="truncate grow">{item.subject || item.reference || '未填写'}</span>
              <Bug size={14} />{links.get(item.id)?.length ?? 0}<ChevronRight size={14} /></span>
          </button>)}
        </div>
      </div>
      <SourceDetail key={current.id} item={current} linked={links.get(current.id) ?? []}
        show={show} back={() => select(undefined)} />
    </div> : <div className="empty source-blank" role="status">
      {all.length ? <><FileSearch />未找到匹配的记录<button className="link" onClick={reset}>清空筛选</button></> :
        <><Icon />暂无{labels.name}记录
          {register && <button className="link" onClick={() => show({ kind: 'form' })}>登记首条{labels.name}</button>}</>}
    </div>}
    {dialog?.kind === 'form' && <SourceForm type={type} existing={dialog.source} close={close} saved={saved} />}
    {dialog?.kind === 'create' && <Editor source={dialog.source} close={close} />}
    {dialog?.kind === 'links' && <SourceLinks source={dialog.source} remove={dialog.remove} close={close}
      saved={() => saved(dialog.source.id)} />}
  </section>
}
