import { lazy, Suspense, useState, useEffect, useMemo, useLayoutEffect, useRef } from 'react'
import { useBrowse } from '../../core/journey'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChartNoAxesCombined,
  Check,
  ChevronLeft,
  ChevronDown,
  ChevronRight,
  Columns3,
  Download,
  Ellipsis,
  ExternalLink,
  FilePlus2,
  Funnel,
  Inbox,
  List,
  MessageSquare,
  Plus,
  Search,
  Star,
  X,
} from 'lucide-react'
import {
  acceptanceState,
  canMove,
  issueKey,
  modules,
  moveBlocker,
  statesFor,
} from '../../../../shared/workspace.mjs'
import { versionsFor } from '../../../../shared/project-versions.mjs'
import { historical, pageTag, tagGroups, tagPage, tagScope, tagsFor, tagTitle } from '../../../../shared/issue-tags.mjs'
import { sampleChangeValues } from '../../../../shared/sample-change.mjs'
import { traceCsvValues, traceLabels } from '../../../../shared/product-trace.mjs'
import { defectKeys, defectLabels, testLinksOf } from '../../../../shared/defect-fields.mjs'
import type { TestLink } from '../../../../shared/workspace-types'
import { canAssignOwners, canCreateIssue, canIssue, canWriteIssues, issueFieldAction } from '../../../../shared/permissions.mjs'
import { ownerIds, sameOwners } from '../../../../shared/issue-owners.mjs'
import { assignmentFields } from '../../../../shared/transfer-presets.mjs'
import { pages, personal, personalFilters, planPages, responsePage, reviewPage, type PlanArrival } from '../../core/navigation'
import { downloadCsv } from '../../core/csv'
import { productModelText } from '../../../../shared/product-model.mjs'
import { relative, stamp } from '../../core/time'
import { targets, useApp, type Filter, type FilterField, type Issue, type Field } from '../../core/workspace'
import { ChunkSkeleton } from '../../ui/chunk-skeleton'
import { IconButton, MenuItem, Popup, SelectionGroup } from '../../ui/controls'
import { display, fields, Picker } from '../../ui/issue-fields'
import { OwnerPicker } from '../../ui/owner-picker'
import { ProjectHeading } from '../../ui/project-heading'
import { SearchForm } from '../../ui/search-form'
import { Metrics } from '../analytics/metrics'
import { Board } from './board'
import { TicketIndicator } from './ticket-progress'
import { DuplicateMark } from './duplicate-merge'
import { filterIssues } from './filters'
import { ModelCaption, ModelCriterion, ProductModelMenu } from './product-model'
import { PinView, useIssueView, ViewMenu, ViewSettings, type SortKey } from './view-controls'
import { pageSizes } from './views.mjs'
import { baseKeys, columnLabels, defaultAsc, gsxKeys, issueColumns, optionalColumn, scopes } from './columns.mjs'
import { matchesQuery, parseQuery } from './query.mjs'
import { QueryDialog } from './query-dialog'
import './workflow-issues.css'

function PlanLoadError() {
  return <div className="empty" role="alert">
    测试计划加载失败
    <button className="link" onClick={() => location.reload()}>刷新页面</button>
  </div>
}

const TestPlans = lazy(async () => import('./test-plans')
  .then(({ TestPlans }) => ({ default: TestPlans }))
  .catch(() => ({ default: PlanLoadError })))

function sampleChangeCells(issue: Issue) {
  const { changed, content, verification } = sampleChangeValues(issue.sampleChange)
  return [changed, content, verification]
}

function useExport(data: ReturnType<typeof issueColumns>) {
  const { project, toast } = useApp()
  return (issues: Issue[]) => {
    const profileKeys = project.defectProfile === 'gsx' ? gsxKeys : []
    const withDepartment = issues.some(i => i.transferDepartment)
    const rows = [
      [...baseKeys.map((k) => columnLabels[k]), '版本', '创建人', '创建时间', '产品型号', '样品是否变更', '变更内容', '验证类型',
        ...Object.values(traceLabels), '生产类型', '制样部分',
        '所属计划', '用例编号', ...defectKeys.map((k) => defectLabels[k]), ...profileKeys.map((k) => columnLabels[k]),
        ...(withDepartment ? ['转接部门'] : []), '描述', '环境', '标签'],
      ...issues.map((i) => [
        issueKey(i.id),
        i.title,
        data.text(i, 'priority'),
        data.text(i, 'state'),
        modules[i.module],
        data.text(i, 'source'),
        data.text(i, 'owner'),
        stamp(i.updated),
        data.text(i, 'version'),
        data.text(i, 'reporter'),
        stamp(i.created),
        productModelText(i.productModel),
        ...sampleChangeCells(i),
        ...traceCsvValues(i),
        data.text(i, 'plan'),
        data.text(i, 'caseCode'),
        ...defectKeys.map((k) => i[k] ?? ''),
        ...profileKeys.map((k) => data.text(i, k)),
        ...(withDepartment ? [i.transferDepartment ?? ''] : []),
        i.description,
        data.text(i, 'environment'),
        data.text(i, 'tags'),
      ]),
    ]
    downloadCsv(project.name + '-缺陷清单', rows)
    toast('已导出 ' + issues.length + ' 条缺陷')
  }
}

const ResponseReport = lazy(() => import('../analytics/response-report').catch(() => ({
  default: () => <div className="empty" role="alert">响应效率加载失败
    <button className="link" onClick={() => location.reload()}>刷新页面</button>
  </div>,
})))

function IssueScopes({ page, children }: { page: string; children?: React.ReactNode }) {
  const { issues, user, go } = useApp()
  return <div className="issue-scopes" role="group" aria-label="项目缺陷范围">
    {[pages[1], ...personal].map((name, index) => <button key={name}
      aria-pressed={page === name || (!index && pageTag(page) >= 0)}
      onClick={() => { if (page !== name) go(name) }}>
      {index ? name : '全部'}<small>{index ? issues.filter(personalFilters(user.id)[index - 1]).length : issues.length}</small>
    </button>)}
    <button aria-pressed={page === responsePage} onClick={() => { if (page !== responsePage) go(responsePage) }}>
      <ChartNoAxesCombined size={15} />{responsePage}
    </button>
    {children}
  </div>
}

export function Issues({ page, initial, create, arrival }: {
  page: string; initial: Filter; create: (link?: TestLink) => void; arrival?: PlanArrival
}) {
  const { project, issues } = useApp()
  // Saved defect views keep their historical page key even though execution now lives in reviews.
  const model = useIssueView(page === reviewPage ? pages[5] : page, initial,
    arrival?.plan ?? (page === pages[5] ? project.testPlans?.[0]?.id : undefined))
  const plan = project.testPlans?.find((p) => p.id === model.view.planId)
  const scoped = useMemo(() => plan ? issues.filter((i) => testLinksOf(i).some((l) => l.planId === plan.id)) : [],
    [issues, plan])
  if (page === responsePage) return (
    <Suspense fallback={<ChunkSkeleton label={page} layout="report" />}>
      <ResponseReport create={() => create()}><IssueScopes page={page} /></ResponseReport>
    </Suspense>
  )
  if (!planPages.includes(page)) return <IssueList model={model} issues={issues} create={() => create()} />
  return (
    <Suspense fallback={<ChunkSkeleton label={page} />}>
      <TestPlans page={page} plan={plan} issues={scoped} create={create} select={model.selectPlan}
        arrival={arrival} saved={!!model.activeId}>
        {plan && <IssueList key={plan.id} model={model} issues={scoped} create={() => create({ planId: plan.id })} />}
      </TestPlans>
    </Suspense>
  )
}

const extra = [
  'module', 'version', 'environment', 'tag', 'reporter', 'sampleChanged', 'sampleVerification',
] as const

function MoreFilters({ filters, submit }: { filters: Filter; submit: (draft: Filter, advanced: boolean) => void }) {
  const [draft, update] = useState(filters)
  function change(key: keyof Filter, value?: number | string) {
    const next = { ...draft, [key]: value }
    if (value === undefined || value === -1) delete next[key]
    update(next)
  }
  return <div className="more-panel">
    <strong>更多筛选</strong>
    {extra.map((k) => <label key={k}>
      {fields[k]}
      <Picker field={k} value={draft[k]} filter onChange={(value) => change(k, value)} />
    </label>)}
    <label>
      产品型号
      <ProductModelMenu filter value={draft.productModel} onChange={(value) => change('productModel', value)} />
    </label>
    <div className="filter-footer">
      <button className="link" onClick={() => submit(draft, true)}><Funnel size={15} />组合筛选</button>
      <button className="btn primary" onClick={() => submit(draft, false)}>应用筛选</button>
    </div>
  </div>
}

function TagOptions({ active, choose }: { active?: number; choose: (id: number) => void }) {
  const [query, search] = useState('')
  const { project } = useApp()
  const tags = tagsFor(project.tagCatalog)
  const q = query.toLowerCase().trim()
  const choices = tagGroups(tags).flatMap(({ root, children }) => [root, ...children])
    .filter(({ name, parentId }) => name.toLowerCase().includes(q) ||
      (parentId !== undefined && tags[parentId].name.toLowerCase().includes(q)))
  const previous = tags.filter((t) => historical(t) && t.name.toLowerCase().includes(q))
  function option({ id, parentId }: typeof tags[number]) {
    return <MenuItem key={id} selected={active === id} onClick={() => choose(active === id ? -1 : id)}>
      <span className={parentId === undefined ? 'tag-option' : 'tag-option child'}>{display('tag', id)}</span>
    </MenuItem>
  }
  return <>
    <input className="project-search" type="search" placeholder="搜索标签" aria-label="搜索标签"
      value={query} onChange={(e) => search(e.target.value)} />
    {choices.map(option)}
    {!!previous.length && <><div className="menu-label">历史标签</div>{previous.map(option)}</>}
    {!choices.length && !previous.length && <div className="menu-label">没有匹配的标签</div>}
  </>
}

function IssueList({ model, issues, create }: {
  model: ReturnType<typeof useIssueView>; issues: Issue[]; create: () => void
}) {
  const { user, change, toast, go, directory, project, open } = useApp()
  const editable = canWriteIssues(user, project.id)
  const { view, patch, navigate, activeId } = model
  const creatable = canCreateIssue(user, project, !!view.planId)
  const { page, mode, filters, q, sort, asc, size, hidden, compact, scope = '全部', query = '' } = view
  const [editing, edit] = useState<Filter>()
  const tags = useMemo(() => tagsFor(project.tagCatalog), [project.tagCatalog])
  const title = tagTitle(page, project.tagCatalog)
  const versions = versionsFor(project.versionCatalog).items
  const data = useMemo(() => issueColumns(directory, project.testPlans ?? [], tags, versions, project.defectSources),
    [directory, project.testPlans, tags, versions, project.defectSources])
  const pinned = view.pinned ?? []
  const keys = [...pinned, ...(view.order ?? model.columns.sortKeys).filter((k) => !hidden.includes(k) && !pinned.includes(k))]
  const table = useRef<HTMLTableElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const layout = keys.join()
  useLayoutEffect(() => {
    const grid = table.current
    if (!grid || !pinned.length) return
    const row = grid.tHead!.rows[0]
    const observer = new ResizeObserver(() => {
      let offset = 0
      for (let n = 0; n < pinned.length; n++) {
        grid.style.setProperty('--pin-' + n, offset + 'px')
        offset += row.cells[n + 1].getBoundingClientRect().width
      }
    })
    for (const cell of Array.from(row.cells)) observer.observe(cell)
    return () => observer.disconnect()
  }, [layout, pinned.length, mode])
  const [pageNo, jump] = useBrowse('pageNo:' + (view.planId ?? 0), 1)
  const [selectedIds, select] = useState<number[]>([])
  const [updating, setUpdating] = useState(0)
  const [conflict, setConflict] = useState(false)
  const exportRows = useExport(data)
  const personalIndex = personal.indexOf(page)
  const metricIssues = useMemo(() => {
    const source = personalIndex < 0 ? issues : issues.filter(personalFilters(user.id)[personalIndex])
    const criteria = { ...filters }
    delete criteria.state
    const rows = filterIssues(source, criteria, q, scope, directory, tags, versions)
    if (!query) return rows
    const parsed = parseQuery(query, project.defectProfile)
    return rows.filter((i) => matchesQuery(parsed, (key) =>
      key === 'tags' ? tagScope(tags, i.tags).map((id) => tags[id]?.name ?? '') :
      key === 'plan' || key === 'caseCode' || key === 'owner' || key === 'source' ? data.values(i, key) : data.text(i, key)))
  }, [issues, personalIndex, user.id, filters, q, query, scope, data, directory, project.defectProfile, tags, versions])
  const found = metricIssues
    .filter((i) => filters.state === undefined || (!i.duplicateOf && i.state === filters.state))
    .sort(data.compare(sort, asc))
  const max = Math.max(1, Math.ceil(found.length / size))
  const current = Math.min(pageNo, max)
  const visible = found.slice((current - 1) * size, current * size)
  // Live workspace updates can change revisions, move rows off this page or remove them from scope.
  const selection = visible.filter((i) => selectedIds.includes(i.id))
  const batchPriority = selection.every((i) => canIssue(user, 'priority', i))
  const all = visible.length > 0 && selection.length === visible.length
  const exportLabel = selection.length ? '导出所选' : '导出'
  const batchStates = statesFor(project.workflow)
    .map((_, i) => i)
    .filter(
      (v) =>
        selection.some((i) => i.state !== v) && selection.every((i) => i.state === v || canMove(i, v, user)),
    )
  const pendingPlans = selection.filter((i) => moveBlocker(i, acceptanceState, user) === 'plan')
  useEffect(() => {
    if (selection.length !== selectedIds.length) select(selection.map((i) => i.id))
    if (pageNo !== current) jump(current)
  }, [selection, selectedIds, pageNo, current])
  const active = Object.keys(filters) as (keyof Filter)[]
  const details = active.filter((k) => k === 'productModel' || extra.some((v) => k === v))
  function clearPage() {
    select([])
    jump(1)
  }
  function reset() {
    const cleared = { filters: {}, q: '', scope: undefined, query: '' }
    if (pageTag(page) >= 0) {
      navigate({ ...view, page: '缺陷管理', ...cleared }, activeId)
      return
    }
    patch(cleared)
    clearPage()
  }
  function filter(field: FilterField, value: number) {
    const next = { ...filters }
    if (value < 0) delete next[field]
    else next[field] = value
    applyFilters(next)
  }
  function applyFilters(next: Filter, expression = query) {
    if (pageTag(page) >= 0 && next.tag !== filters.tag) {
      navigate({ ...view, page: next.tag == null ? pages[1] : tagPage(next.tag), filters: next, query: expression }, activeId)
      return
    }
    patch({ filters: next, query: expression })
    clearPage()
  }
  function removeFilter(field: keyof Filter) {
    const next = { ...filters }
    delete next[field]
    applyFilters(next)
  }
  function turn(page: number) {
    jump(page)
    select([])
    document.querySelector('main')?.scrollTo(0, 0)
  }
  useEffect(() => {
    const keydown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('[role="dialog"]')) select([])
    }
    document.addEventListener('keydown', keydown)
    return () => document.removeEventListener('keydown', keydown)
  }, [])
  useEffect(() => {
    if (!conflict || updating) return
    setConflict(false)
    toast('数据已变更，本次未修改任何缺陷。请核对最新数据后重新勾选')
  }, [conflict, updating, toast])
  async function batch(...[key, value, department]: ['owner', number[], string?] | ['priority' | 'state', number]) {
    if (!editable || updating || !selection.length) return
    if (key === 'state' && !batchStates.includes(value)) return
    if (key === 'priority' && !batchPriority) return
    if (key === 'owner' && !selection.every((i) => canAssignOwners(user, i))) return
    const count = selection.filter((issue) => {
      if (key !== 'owner') return issue[key] !== value
      const teamChanged = project.defectProfile === 'gsx' ? !!department && department !== issue.department :
        department !== undefined && department !== (issue.transferDepartment ?? '')
      return teamChanged || !sameOwners(ownerIds(issue), value)
    }).length
    if (!count) return toast('所选缺陷的' + fields[key] + '已经是该值')
    setUpdating(count)
    try {
      // Validate every selected revision, even for rows that already have this value.
      const result = await change(
        { kind: 'edit', targets: targets(selection),
          fields: key === 'owner' ? assignmentFields(value, project, department) : { [key]: value } },
        '已更新 ' + count + ' 条缺陷',
        () => {
          select([])
          setConflict(true)
        },
      )
      if (result !== undefined) select([])
    } finally {
      setUpdating(0)
    }
  }
  return (
    <>
      <div className="heading">
        {view.planId ? <h3>{issues.length} 个缺陷</h3> : page === pages[1] ? <ProjectHeading label="缺陷管理" /> :
          <h1 className="truncate" title={title}>{title}</h1>}
        <PinView model={model} />
        <div className="grow" />
        <button
          className="btn export"
          aria-label={exportLabel}
          title={exportLabel + ' ' + (selection.length || found.length) + ' 条缺陷为 CSV'}
          disabled={!found.length || !!updating}
          onClick={() => exportRows(selection.length ? selection : found)}
        >
          <Download size={16} />
          <span>{exportLabel}</span>
        </button>
        {creatable ? (
          <button className="btn primary" onClick={create}>
            <Plus size={18} />
            新建缺陷
          </button>
        ) : !editable && <span className="access-level">只读</span>}
      </div>
      {!view.planId && <IssueScopes page={page}>
        <Popup name="标签筛选" className="issue-tags" wide={230} align="right" trigger={<>标签<ChevronDown size={14} /></>}>
          {(close) => <TagOptions active={filters.tag} choose={(id) => {
            close()
            if (page === pages[1] && id >= 0)
              navigate({ ...view, page: tagPage(id), filters: { ...filters, tag: id } }, activeId)
            else filter('tag', id)
          }} />}
        </Popup>
      </IssueScopes>}
      {view.planId && <button className="link plan-all-issues" onClick={() => go(pages[1])}>查看项目全部缺陷</button>}
      <Metrics
        issues={metricIssues}
        active={filters.state}
        choose={(v) => filter('state', v)}
        history={personalIndex < 0}
      />
      <div className="issue-tools">
        <SearchForm className="toolbar" label="缺陷筛选" onReset={reset} disabled={!!updating}
          extra={<>
            <div className="grow" />
            <ViewMenu model={model} />
            <SelectionGroup aria-label="缺陷视图">
              {(['列表', '看板'] as const).map((m, i) => (
                <button
                  className={mode === m ? 'selected' : ''}
                  aria-pressed={mode === m}
                  aria-label={m}
                  title={m}
                  key={m}
                  onClick={() => {
                    if (mode === m) return
                    patch({ mode: m })
                    clearPage()
                  }}
                >
                  {i ? <Columns3 size={16} /> : <List size={17} />}
                  <span>{m}</span>
                </button>
              ))}
            </SelectionGroup>
            <ViewSettings model={model} reset={clearPage} />
          </>}>
          <div className="search">
            <Search size={17} />
            <input
              ref={search}
              aria-label="搜索缺陷"
              title="搜索标题、编号、描述、状态、模块、标签或产品型号"
              placeholder={scope === '全部' ? '搜索缺陷标题或编号' : '搜索缺陷' + scope}
              value={q}
              onChange={(e) => {
                patch({ q: e.target.value })
                clearPage()
              }}
            />
            {q && (
              <IconButton
                name="清空搜索"
                icon={X}
                onClick={() => {
                  patch({ q: '' })
                  clearPage()
                  search.current?.focus()
                }}
              />
            )}
            <Popup name="搜索范围" tip={'搜索范围：' + scope} className="search-scope"
              trigger={<ChevronDown size={15} />}>
              {(close) => <>
                <div className="menu-label">搜索范围</div>
                {scopes.map((item) => <MenuItem key={item} selected={item === scope}
                  onClick={() => { patch({ scope: item }); clearPage(); close() }}>{item}</MenuItem>)}
              </>}
            </Popup>
          </div>
          <div className="filters">
            {(['state', 'priority', 'owner'] as const).map((k) => (
              <Picker key={k} field={k} value={filters[k]} filter onChange={(v) => filter(k, v)} />
            ))}
            <Popup
              name="更多筛选"
              tip="更多筛选"
              wide={288}
              className={'btn more' + (details.length || query ? ' chosen' : '')}
              trigger={
                <>
                  <Funnel size={15} />
                  <span>更多筛选</span>
                  {details.length > 0 && details.length}
                </>
              }
            >
              {(close) => <MoreFilters filters={filters} submit={(draft, advanced) => {
                close()
                if (advanced) edit(draft)
                else applyFilters(draft)
              }} />}
            </Popup>
          </div>
        </SearchForm>
      </div>
      {editing && <QueryDialog source={query} close={() => edit(undefined)}
        apply={(value) => { applyFilters(editing, value); edit(undefined) }} />}
      {(active.length > 0 || q || query) && (
        <div className="applied">
          <span>找到 {found.length} 条</span>
          {query && <button title={query} onClick={() => edit(filters)}><span className="truncate">{query}</span></button>}
          {active.map((f) => (
            <button key={f} onClick={() => removeFilter(f)}>
              {f === 'productModel' ? (
                <ModelCriterion value={filters[f]!} />
              ) : (
                <>{fields[f]}：{display(f, filters[f]!)}</>
              )}
              <X size={13} />
            </button>
          ))}
          <button className="link" onClick={reset}>
            清空筛选
          </button>
        </div>
      )}
      {updating > 0 ? (
        <div className="bulk" role="status">
          {conflict ? '数据已变更，正在同步最新缺陷…' : '正在更新 ' + updating + ' 条缺陷…'}
        </div>
      ) : selection.length > 0 && (
        <div className="bulk">
          <strong>已选 {selection.length} 条</strong>
          <OwnerPicker selection={selection} onChange={(ids, team) => batch('owner', ids, team)} />
          {editable && (['priority', 'state'] as const).map((k) =>
            (k === 'state' ? !batchStates.length : !batchPriority) ? null : (
              <Picker
                key={k}
                field={k}
                label={'批量修改' + fields[k]}
                choices={k === 'state' ? batchStates : undefined}
                onChange={(v) => batch(k, v)}
              />
            ),
          )}
          {!!pendingPlans.length && (
            <button className="link" onClick={() => open(pendingPlans[0].id, { order: pendingPlans.map((i) => i.id) })}>
              <FilePlus2 size={15} />{pendingPlans.length} 条待提交方案
            </button>
          )}
          <div className="grow" />
          <IconButton name="取消选择" icon={X} onClick={() => select([])} />
        </div>
      )}
      {mode === '列表' ? (
        <section className={'list-frame' + (compact ? ' dense' : '')}>
          <div className="table-wrap">
            <table ref={table} className={keys.some(optionalColumn) || pinned.length ? 'custom-grid' : ''}
              style={{ '--grid-width': (keys.length * 134 + 230) + 'px' } as React.CSSProperties}>
              <thead>
                <tr>
                  <th className="check">
                    <input
                      type="checkbox"
                      aria-label="选择本页"
                      disabled={!visible.length || !!updating}
                      checked={all}
                      ref={(el) => {
                        if (el) el.indeterminate = !!selection.length && !all
                      }}
                      onChange={() => select(all ? [] : visible.map((i) => i.id))}
                    />
                  </th>
                  {keys.map((key) => {
                    const col = columnLabels[key]
                    const Icon = sort === key ? (asc ? ArrowUp : ArrowDown) : ArrowUpDown
                    return (
                      <th
                        key={col}
                        className={cellClass(key, pinned)}
                        aria-sort={sort === key ? (asc ? 'ascending' : 'descending') : undefined}
                      >
                        <button
                          onClick={() => {
                            patch({ sort: key, asc: sort === key ? !asc : defaultAsc(key) })
                            clearPage()
                          }}
                        >
                          {key === 'state' ? '工单进度' : col}
                          {(key === 'priority' || key === 'updated' || sort === key) && <Icon size={13} />}
                        </button>
                      </th>
                    )
                  })}
                  <th className="end" />
                </tr>
              </thead>
              <tbody>
                {visible.map((i) => (
                  <Row
                    key={i.id}
                    item={i}
                    results={found}
                    keys={keys}
                    pinned={pinned}
                    data={data}
                    disabled={!!updating}
                    checked={selectedIds.includes(i.id)}
                    toggle={() =>
                      select((prev) =>
                        prev.includes(i.id) ? prev.filter((id) => id !== i.id) : [...prev, i.id],
                      )
                    }
                  />
                ))}
              </tbody>
            </table>
          </div>
          {!found.length && (
            <div className="empty" role="status">
              <Inbox />
              {q || active.length || query ? (
                '暂无符合条件的缺陷'
              ) : personalIndex >= 0 ? (
                <>
                  暂无{title}缺陷
                  <button className="link" onClick={() => go('缺陷管理')}>
                    查看全部缺陷
                  </button>
                </>
              ) : (
                <>
                  {view.planId ? '当前计划暂无缺陷' : '当前项目暂无缺陷'}
                  {creatable && <button className="link" onClick={create}>
                    创建首条缺陷
                  </button>}
                </>
              )}
            </div>
          )}
          <div className="pagination">
            <span>共 {found.length} 条</span>
            <Popup
              name="每页条数"
              className="btn size"
              trigger={
                <>
                  {size} 条 / 页<ChevronRight size={13} />
                </>
              }
            >
              {(close) =>
                pageSizes.map((n) => (
                  <MenuItem
                    key={n}
                    selected={size === n}
                    onClick={() => {
                      patch({ size: n })
                      clearPage()
                      close()
                    }}
                  >
                    {n} 条 / 页
                  </MenuItem>
                ))
              }
            </Popup>
            <div className="grow" />
            <button aria-label="上一页" disabled={current <= 1} onClick={() => turn(current - 1)}>
              <ChevronLeft size={16} />
            </button>
            {Array.from({ length: max }, (_, i) => i + 1).map((n) => {
              if (
                max > 7 &&
                n > 1 &&
                n < max &&
                Math.abs(current - n) > 1 &&
                !(n < 5 && current < 4) &&
                !(n > max - 4 && current > max - 3)
              ) {
                return n === 2 || n === max - 1 ? <span key={n} className="page-gap">…</span> : null
              }
              return (
                <button
                  key={n}
                  className={n === current ? 'page-number active' : 'page-number'}
                  aria-current={n === current ? 'page' : undefined}
                  onClick={() => turn(n)}
                >
                  {n}
                </button>
              )
            })}
            <span className="page-position">{current} / {max}</span>
            <button aria-label="下一页" disabled={current >= max} onClick={() => turn(current + 1)}>
              <ChevronRight size={16} />
            </button>
            {max > 1 && <form key={current} className="page-jump" onSubmit={(e) => {
              e.preventDefault()
              const n = Number(new FormData(e.currentTarget).get('page'))
              if (Number.isInteger(n) && n > 0 && n <= max) turn(n)
            }}>
              跳至<input aria-label="跳至页码" name="page" type="number" min={1} max={max} required defaultValue={current} />
              <button type="submit" aria-label="跳转" title="跳转"><ChevronRight size={14} /></button>
            </form>}
          </div>
        </section>
      ) : (
        <Board
          items={found}
          filters={filters}
          q={JSON.stringify([q, scope, query])}
          clearState={() => {
            const next = { ...filters }
            delete next.state
            patch({ filters: next })
          }}
        />
      )}
    </>
  )
}

function cellClass(key: SortKey, pinned: SortKey[]) {
  const index = pinned.indexOf(key)
  return 'col-' + key + (optionalColumn(key) ? ' optional-col' : '') +
    (index < 0 ? '' : ' pinned pin-' + index + (index === pinned.length - 1 ? ' last-pin' : ''))
}

function Row({
  item: i,
  results,
  keys,
  pinned,
  data,
  checked,
  disabled,
  toggle,
}: {
  item: Issue
  results: Issue[]
  keys: SortKey[]
  pinned: SortKey[]
  data: ReturnType<typeof issueColumns>
  checked: boolean
  disabled: boolean
  toggle: () => void
}) {
  const { open, change, user, members, project } = useApp()
  const comments = i.history.filter((h) => h.text).length
  const watching = i.followers.includes(user.id)
  function assign(ids: number[], department?: string) {
    return change({ kind: 'edit', targets: targets([i]), fields: assignmentFields(ids, project, department) }, '已更新 ' + issueKey(i.id))
  }
  function update(k: Exclude<Field, 'reporter' | 'owner'>, v: number) {
    if (k === 'state' && !canMove(i, v, user)) return
    return change({ kind: 'edit', targets: targets([i]), fields: { [k]: v } }, '已更新 ' + issueKey(i.id))
  }
  function openRow() {
    open(i.id, { order: results.map((row) => row.id) })
  }
  return (
    <tr onClick={openRow} className={checked ? 'checked' : ''}>
      <td className="check" onClick={(e) => e.stopPropagation()}>
        <input
          type="checkbox"
          aria-label={'选择 ' + issueKey(i.id)}
          disabled={disabled}
          checked={checked}
          onChange={toggle}
        />
      </td>
      {keys.map((k) => {
        const className = cellClass(k, pinned)
        if (k === 'id') return <td key={k} className={className}>{issueKey(i.id)}</td>
        if (k === 'title') return (
          <td key={k} className={className}>
            <div>
              <button title={i.title} data-review-id={i.id} className="truncate">{i.title}</button>
              <DuplicateMark issue={i} />
              {comments > 0 && (
                <span className="comments">
                  <MessageSquare size={13} />
                  {comments}
                </span>
              )}
            </div>
            <ModelCaption value={i.productModel} />
          </td>
        )
        if (k === 'owner') return (
          <td className={className} key={k}>
            <OwnerPicker issue={i} label={issueKey(i.id) + ' ' + fields[k]} onChange={assign} />
            {i.transferDepartment && <small className="truncate" title={i.transferDepartment}>{i.transferDepartment}</small>}
          </td>
        )
        if (k === 'priority' || k === 'state' || k === 'module') return (
            <td className={className} key={k}>
              <Picker
                field={k}
                readOnly={k !== 'state' && !canIssue(user, issueFieldAction(k), i)}
                value={i[k]}
                className="quick"
                onChange={(v) => update(k, v)}
                label={issueKey(i.id) + ' ' + fields[k]}
                menuEnd={k === 'state' && moveBlocker(i, acceptanceState, user) === 'plan' ? (close) => (
                  <MenuItem onClick={() => { close(); openRow() }}>
                    <FilePlus2 size={15} />验收前先提交方案
                  </MenuItem>
                ) : undefined}
                choices={
                  k === 'state'
                    ? statesFor(i.workflow).map((_, x) => x).filter((s) => i.state === s || canMove(i, s, user))
                    : undefined
                }
                trigger={k === 'state' ? <TicketIndicator issue={i} /> : display(k, i[k])}
              />
            </td>
          )
        const value = k === 'created' || k === 'updated' ? stamp(i[k]) : data.text(i, k)
        if (k === 'source') return <td key={k} className={className} title={data.sourceTitle(i)} data-label={columnLabels[k]}>
          {value || <span className="dim">未关联</span>}
        </td>
        return <td key={k} className={className} title={value} data-label={columnLabels[k]}>
          {k === 'updated' ? relative(i.updated) : <span className="truncate">{value || '未填写'}</span>}
        </td>
      })}
      <td className="end">
        <Popup
          name={'操作 ' + issueKey(i.id)}
          tip="更多操作"
          align="right"
          className="icon-btn"
          trigger={<Ellipsis size={18} />}
        >
          {(close) => (
            <>
              <MenuItem
                onClick={() => {
                  close()
                  openRow()
                }}
              >
                <ExternalLink size={15} />
                查看详情
              </MenuItem>
              <MenuItem
                onClick={() => {
                  close()
                  change(
                    { kind: 'watch', targets: targets([i]), watch: !watching },
                    watching ? '已取消关注' : '已关注',
                  )
                }}
              >
                <Star size={15} />
                {watching ? '取消关注' : '关注缺陷'}
              </MenuItem>
              {canAssignOwners(user, i) && !ownerIds(i).includes(user.id) && (
                <MenuItem
                  onClick={() => {
                    close()
                    const eligible = new Set(members.filter((m) => canWriteIssues(m, i.project)).map((m) => m.id))
                    assign([...ownerIds(i).filter((id) => eligible.has(id)), user.id])
                  }}
                >
                  <Check size={15} />
                  分配给我
                </MenuItem>
              )}
            </>
          )}
        </Popup>
      </td>
    </tr>
  )
}
