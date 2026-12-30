import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  BookOpen, ChevronDown, ChevronRight, Folder, FolderTree, GitCompareArrows, History,
  ListPlus, Pencil, Plus, X,
} from 'lucide-react'
import { canWriteTests, isAdmin, libraryAccess } from '../../../../shared/permissions.mjs'
import { priorities } from '../../../../shared/workspace.mjs'
import type { LibraryQuery, LibraryVersion, TestPlan } from '../../../../shared/workspace-types'
import { Context, useApp } from '../../core/workspace'
import { IconButton } from '../../ui/controls'
import { SearchForm } from '../../ui/search-form'
import { LibraryEditor } from './library-editor'
import { TestDataTools } from './test-data'
import { LibrarySwitcher } from './library-access'
import { libraryScopes, type LibraryScope } from './library-scope'
import { matchPlan, PlanningReview, type Candidate, type Review } from './library-planning'
import { LibraryPager, LibraryStatus, VersionHistory, memberName, useLibraryPage } from './library-versions'
import { useBrowse } from '../../core/journey'
import './test-library.css'

type ModuleNode = { name: string; path: string; children: Map<string, ModuleNode> }
type Query = Omit<LibraryQuery, 'id' | 'project'>
type Props = { plan?: TestPlan; selectPlan: (id: number) => void; choosePlan: (id: number) => void }
const start: Query = { q: '', module: '', children: true, page: 1, size: 20 }

function moduleTree(paths: string[]) {
  const root = new Map<string, ModuleNode>()
  for (const path of paths) {
    let nodes = root
    let prefix = ''
    for (const name of path.split('/')) {
      prefix = prefix ? prefix + '/' + name : name
      if (!nodes.has(name)) nodes.set(name, { name, path: prefix, children: new Map() })
      nodes = nodes.get(name)!.children
    }
  }
  return root
}

function ModuleTree({ paths, value, choose }: {
  paths: string[]; value: string; choose: (path: string) => void
}) {
  const root = useMemo(() => moduleTree(paths), [paths])
  const [closed, collapse] = useState(new Set<string>())
  function toggle(path: string) {
    const next = new Set(closed)
    if (next.has(path)) next.delete(path)
    else next.add(path)
    collapse(next)
  }
  function branch(node: ModuleNode, depth: number) {
    const { path, name, children } = node
    const hidden = closed.has(path)
    return <li key={path}>
      <div style={{ paddingLeft: Math.min(depth, 5) * 12 }}>
        {children.size > 0 ? <IconButton name={(hidden ? '展开模块 ' : '折叠模块 ') + path}
          icon={hidden ? ChevronRight : ChevronDown} aria-expanded={!hidden} onClick={() => toggle(path)} /> :
          <Folder size={14} />}
        <button className="library-module" title={path} aria-label={'选择模块 ' + path}
          aria-pressed={value === path} onClick={() => choose(path)}><span className="truncate">{name}</span></button>
      </div>
      {!hidden && !!children.size && <ul>{Array.from(children.values(), (n) => branch(n, depth + 1))}</ul>}
    </li>
  }
  return <div className="library-tree">
    <button className="library-module" aria-pressed={!value} onClick={() => choose('')}>
      <FolderTree size={15} />全部模块
    </button>
    <ul>{Array.from(root.values(), (node) => branch(node, 0))}</ul>
  </div>
}

export function TestLibrary({ initial, heading, ...props }: Props & {
  initial?: { project: number; id: number }; heading: (showTarget: boolean) => ReactNode
}) {
  const app = useApp()
  const { project, user } = app
  const scopes = Array.from(libraryScopes([project], user).values())
  const [choice, choose] = useBrowse('library:choice', initial?.project ?? scopes[0]?.id)
  const [arrival, locate] = useBrowse('library:arrival', initial)
  const scope = scopes.find((s) => s.id === choice) ?? scopes[0]
  useEffect(() => {
    if (choice !== undefined && choice !== scope?.id) {
      choose(scope?.id)
      locate(undefined)
      app.toast('该用例库已不可访问')
    }
  }, [choice, scope?.id])
  if (!scope) return <>{heading(false)}<div role="status" className="empty"><BookOpen />暂无可访问的用例库</div></>
  // The shared view cannot accidentally trace cases or assign maintainers in the host project.
  const value: typeof app = scope.external ? {
    ...app, project: { id: scope.id, name: scope.name, libraryRev: scope.libraryRev },
    issues: [], members: [user], directory: [user],
    change: (input, ...args) => input.kind === 'testLibrary' && input.action === 'save'
      ? app.change({ ...input, project: scope.id }, ...args) : Promise.resolve(undefined),
  } : isAdmin(user) ? {
    ...app, members: app.directory.filter((member) => libraryAccess(member, project) === 'maintain'),
  } : app
  return <>
    {heading(!scope.external && scope.access === 'maintain' && canWriteTests(user, project.id))}
    <LibrarySwitcher scopes={scopes} selected={scope} choose={(id) => { locate(undefined); choose(id) }} />
    <Context.Provider value={value}>
      <ProjectLibrary key={[scope.id, user.id, scope.access].join(':')} {...props} scopeInfo={scope}
        plan={!scope.external && canWriteTests(user, project.id) ? props.plan : undefined}
        history={arrival?.project === scope.id ? arrival.id : undefined}
        clearArrival={() => locate(undefined)} />
    </Context.Provider>
  </>
}

function ProjectLibrary({ plan, selectPlan, choosePlan, scopeInfo, history, clearArrival }: Props & {
  scopeInfo: LibraryScope; history?: number; clearArrival: () => void
}) {
  const { project, directory, toast, user } = useApp()
  const editable = scopeInfo.access === 'maintain'
  const key = 'library:' + project.id + ':' + scopeInfo.access
  const [search, setSearch] = useBrowse(key + ':search', '')
  const [query, setQuery] = useBrowse(key + ':query', start)
  const [reload, setReload] = useState(0)
  const { data, modules, error, retry } = useLibraryPage(query, reload)
  const [editor, edit] = useState<{ item?: LibraryVersion }>()
  const [historyId, showHistory] = useState(history)
  const [review, showReview] = useState<Review>()
  const top = useRef<HTMLDivElement>(null)
  const refresh = () => setReload((n) => n + 1)

  useEffect(() => {
    if (search.trim() === query.q) return
    const timer = window.setTimeout(() => {
      setQuery((old) => ({ ...old, q: search.trim(), page: 1 }))
    }, 220)
    return () => window.clearTimeout(timer)
  }, [search, query.q])

  function filter(change: Partial<Query>) {
    setQuery((old) => ({ ...old, page: 1, ...change }))
  }
  function turn(page: number, size = query.size) {
    filter({ page, size })
    top.current?.scrollIntoView({ block: 'start' })
  }

  // Selections span pages, but never carry a stale revision into a different plan or library.
  const scope = [plan?.id, plan?.rev, project.libraryRev, reload].join(':')
  const [selection, setSelection] = useState<{ scope: string; rows: Candidate[] }>()
  const selected = selection?.scope === scope ? selection.rows : []
  const ids = new Set(selected.map((r) => r.item.id))
  const match = useMemo(() => plan ? matchPlan(plan) : (item: LibraryVersion): Candidate => ({ item }), [plan])
  const rows = (data?.items ?? []).map(match)
  const eligible = rows.filter((row) => !row.reason)
  const pageIds = new Set(eligible.map(({ item }) => item.id))
  const count = eligible.filter(({ item }) => ids.has(item.id)).length
  function choose(rows: Candidate[]) {
    if (rows.length > 100) return toast('单次最多规划 100 条用例')
    setSelection(rows.length ? { scope, rows } : undefined)
  }
  function saved() {
    if (!editor?.item) {
      setSearch('')
      filter({ q: '', module: '' })
    }
    edit(undefined)
    setSelection(undefined)
    refresh()
  }

  const dataTools = (exampleOnly = false) => <TestDataTools writable={editable} exampleOnly={exampleOnly}
    empty={!project.libraryRev} scope={{ module: 'library', query, selected: selected.map(row => row.item) }}
    saved={({ planId }) => {
      if (planId && !scopeInfo.external) choosePlan(planId)
      saved()
    }} />
  return <section className="test-library" aria-label="项目用例库">
    <SearchForm className="plan-tools library-tools" ref={top} label="用例库筛选"
      onReset={() => { setSearch(''); setQuery({ ...start, size: query.size }); setSelection(undefined) }}
      refreshLabel="刷新用例库" loading={!data && !error} onRefresh={() => {
        if (search.trim() !== query.q) filter({ q: search.trim() })
        refresh()
      }} extra={<>
        {data && <small role="status">{data.total} 个用例</small>}
        <span className="grow" />
        {dataTools()}
        {editable && <>
          {!scopeInfo.external && canWriteTests(user, project.id) && <button className="btn" disabled={!plan || !selected.length}
            title={plan ? '规划到 ' + plan.name : '暂无测试计划'}
            onClick={() => plan && showReview({ scope, plan, rows: selected })}>
            <ListPlus size={16} />规划用例
          </button>}
          <button className="btn primary" onClick={() => edit({})}><Plus size={16} />新建库用例</button>
        </>}
      </>}>
      <input type="search" aria-label="搜索库用例" placeholder="搜索用例编号或标题" maxLength={256}
        value={search} onChange={(e) => setSearch(e.target.value)} />
    </SearchForm>
    <div className="library-layout">
      <section className="library-modules" aria-label="用例模块树">
        <label className="library-checkbox"><input type="checkbox" checked={query.children}
          onChange={(e) => filter({ children: e.target.checked })} />包含子模块</label>
        <ModuleTree paths={modules} value={query.module} choose={(module) => filter({ module })} />
      </section>
      <div className="library-results">
        <div className="library-context">
          {editable && plan && <label className="library-checkbox">
            <input type="checkbox" aria-label="全选本页可规划用例" disabled={!eligible.length}
              checked={!!count && count === eligible.length}
              ref={(el) => { if (el) el.indeterminate = count > 0 && count < eligible.length }}
              onChange={(e) => choose(e.target.checked
                ? [...selected, ...eligible.filter((r) => !ids.has(r.item.id))]
                : selected.filter((r) => !pageIds.has(r.item.id)))} />本页
          </label>}
          <span className="truncate" title={query.module}>{query.module || '全部模块'}</span>
          <span className="grow" />
          {editable && selection && <div className="library-selection">
            <span role="status">{selected.length ? '已选 ' + selected.length + ' / 100' :
              '计划或用例库已变化，选择已失效'}</span>
            <IconButton name="清空选择" icon={X} onClick={() => setSelection(undefined)} />
          </div>}
        </div>
        {!data ? <LibraryStatus error={error} retry={retry} /> : !rows.length ?
          <div className="empty"><BookOpen />{query.module || query.q ? '无匹配用例' : <>用例库暂无用例{dataTools(true)}</>}</div> :
          rows.map((row) => {
            const { item, source, reason } = row
            return <article key={item.id} className="library-row">
              {editable && plan && <input type="checkbox" aria-label={'选择用例 ' + item.code}
                checked={ids.has(item.id)} disabled={!!reason || (ids.size >= 100 && !ids.has(item.id))}
                onChange={(e) => choose(e.target.checked ? [...selected, row] :
                  selected.filter((r) => r.item.id !== item.id))} />}
              <div className="library-summary">
                <small>{item.code} · v{item.version} · {item.module || '无模块'}</small>
                <button aria-label={'查看用例 ' + item.code} onClick={() => showHistory(item.id)}>{item.title}</button>
                <small>{item.caseType} · P{item.importance} {priorities[item.importance]} ·{' '}
                  {item.automated ? '自动化' : '手动'} · 维护人：{memberName(directory, item.maintainer)}</small>
              </div>
              <div className="library-actions">
                {plan && <span className={source && !reason ? 'library-upgrade' : ''}>
                  {source && <>计划 v{source.version} · </>}{reason || (source ? '可升级' : '未规划')}
                </span>}
                {plan && source && source.version !== item.version &&
                  <IconButton name={'对比版本 ' + item.code} icon={GitCompareArrows}
                    onClick={() => showReview({ scope, plan, rows: [row] })} />}
                <IconButton name={'版本历史 ' + item.code} icon={History} onClick={() => showHistory(item.id)} />
                {editable && <IconButton name={'编辑库用例 ' + item.code} icon={Pencil}
                  onClick={() => edit({ item })} />}
              </div>
            </article>
          })}
        {data && <LibraryPager data={data} size={query.size} turn={turn} resize={(size) => turn(1, size)} />}
      </div>
    </div>
    {editor && <LibraryEditor item={editor.item} module={query.module} modules={modules}
      close={() => edit(undefined)} saved={saved} />}
    {historyId !== undefined && <VersionHistory id={historyId} selectPlan={selectPlan} external={scopeInfo.external}
      close={() => {
        showHistory(undefined)
        clearArrival()
        if (history) top.current?.querySelector('input')?.focus()
      }} />}
    {review && <PlanningReview review={review} scope={scope} close={() => showReview(undefined)}
      selectPlan={selectPlan} refresh={refresh} editable={editable} />}
  </section>
}
