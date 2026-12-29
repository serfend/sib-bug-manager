import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react'
import { issueKey, priorities, statesFor } from '../../../../shared/workspace.mjs'
import { caseHistory, caseResults, testLinksOf } from '../../../../shared/defect-fields.mjs'
import type { LibraryFields, LibraryPage, LibraryQuery, LibraryVersion } from '../../../../shared/workspace-types'
import { CaseHistory } from './case-runs'
import { apiFetch } from '../../core/api'
import { stamp } from '../../core/time'
import { useApp, type Member } from '../../core/workspace'
import { IconButton, Modal } from '../../ui/controls'

type Query = Omit<LibraryQuery, 'project' | 'id'> | { id: number; page: number; size: number }
type ResponseState = { key: string; data?: LibraryPage; error?: string }

export function useLibraryPage(query: Query | null, reload = 0) {
  const { project, user } = useApp()
  const [attempt, retry] = useState(0)
  const [response, setResponse] = useState<ResponseState>()
  const params = new URLSearchParams({ project: String(project.id) })
  if (query) {
    params.set('page', String(query.page))
    params.set('size', String(query.size))
  }
  if (query && 'id' in query) params.set('id', String(query.id))
  else if (query) {
    if (query.q) params.set('q', query.q)
    if (query.module) params.set('module', query.module)
    if (query.children) params.set('children', '1')
  }
  const url = query ? 'test-library?' + params : ''
  const key = [url, user.id, project.libraryRev, reload, attempt].join(':')
  useEffect(() => {
    if (!url) return
    const controller = new AbortController()
    async function load() {
      try {
        const res = await apiFetch(url, {
          cache: 'no-store', headers: { 'X-Sib-Actor': String(user.id) },
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
        })
        const body = await res.json()
        if (controller.signal.aborted) return
        if (!res.ok) setResponse({ key, error: body.message || '读取用例库失败' })
        else setResponse({ key, data: body })
      } catch {
        if (!controller.signal.aborted) setResponse({ key, error: '无法读取用例库，请稍后重试' })
      }
    }
    load()
    return () => controller.abort()
  }, [key, url, user.id])
  const current = response?.key === key ? response : undefined
  return { data: current?.data, error: current?.error, modules: response?.data?.modules ?? [],
    retry: () => retry((n) => n + 1) }
}

export function LibraryStatus({ error, retry }: { error?: string; retry: () => void }) {
  return error ? <div className="library-error" role="alert">
    {error}<button className="btn" onClick={retry} type="button"><RefreshCw size={14} />重试</button>
  </div> : <div className="library-loading" role="status">正在加载用例…</div>
}

export function LibraryPager({ data, size, turn, resize }: {
  data: LibraryPage; size: number; turn: (page: number) => void; resize?: (size: number) => void
}) {
  const { total, page } = data
  const max = Math.max(1, Math.ceil(total / size))
  const label = resize ? '用例库' : '版本历史'
  return <div className="library-pager">
    <span>共 {total} 条</span>
    {resize && <select aria-label="用例库每页条数" value={size} onChange={(e) => resize(+e.target.value)}>
      {[20, 50, 100].map((n) => <option key={n} value={n}>{n} 条 / 页</option>)}
    </select>}
    <span className="grow" />
    <IconButton name={label + '上一页'} icon={ChevronLeft} disabled={page <= 1} onClick={() => turn(page - 1)} />
    <span>{page} / {max}</span>
    <IconButton name={label + '下一页'} icon={ChevronRight} disabled={page >= max} onClick={() => turn(page + 1)} />
    {max > 1 && <form key={page} className="page-jump" onSubmit={(e) => {
      e.preventDefault()
      const n = Number(new FormData(e.currentTarget).get('page'))
      if (Number.isInteger(n) && n > 0 && n <= max) turn(n)
    }}>
      跳至<input name="page" aria-label={label + '跳至页码'} type="number" required
        min={1} max={max} defaultValue={page} />
      <button className="icon-btn" aria-label={label + '跳转'} title="跳转"><ChevronRight size={15} /></button>
    </form>}
  </div>
}

export function memberName(members: Member[], id: number) {
  return members.find((m) => m.id === id)?.name ?? '成员 #' + id
}

const labels = {
  title: '用例标题', module: '用例模块', caseType: '用例类型', importance: '重要程度',
  automated: '执行方式', maintainer: '维护人', precondition: '前置条件', steps: '测试步骤', notes: '备注',
}

export function VersionFields({ item, previous, headings }: {
  item: LibraryFields; previous?: LibraryFields; headings?: [string, string]
}) {
  const { directory } = useApp()
  type Key = keyof typeof labels
  function value(fields: LibraryFields, key: Key) {
    switch (key) {
      case 'automated': return fields.automated ? '自动化' : '手动'
      case 'importance': return 'P' + fields.importance + ' ' + priorities[fields.importance]
      case 'maintainer': return memberName(directory, fields.maintainer)
      case 'steps': return <ol>{fields.steps.map((step, i) => <li key={i}>
        <div>{step.description}</div>
        <div className="library-expected">预期：{step.expected || '未填写'}</div>
      </li>)}</ol>
      default: return fields[key] || (key === 'module' ? '无模块' : '未填写')
    }
  }
  return <dl className={'library-fields' + (previous ? ' library-compare' : '')}>
    {(Object.keys(labels) as Key[]).map((key) => {
      const changed = previous && JSON.stringify(previous[key]) !== JSON.stringify(item[key])
      return <div key={key} className={changed ? 'library-changed' : ''}>
        <dt>{labels[key]}{changed && <small>有变更</small>}</dt>
        {previous && <dd><small>{headings?.[0]}</small>{value(previous, key)}</dd>}
        <dd>{previous && <small>{headings?.[1]}</small>}{value(item, key)}</dd>
      </div>
    })}
  </dl>
}

type TraceActions = { close: () => void; selectPlan: (id: number) => void }

function VersionTrace({ version, selectPlan, close }: TraceActions & { version: LibraryVersion }) {
  const { project, issues, open } = useApp()
  const plans = (project.testPlans ?? []).flatMap((plan) => plan.cases
    .filter((item) => item.source?.id === version.id && item.source.version === version.version)
    .map((item) => ({ plan, item, history: caseHistory(item) })))
  const targets = new Set(plans.map(({ plan, item }) => plan.id + ':' + item.id))
  const defects = new Map<string, Map<number, (typeof issues)[number]>>()
  for (const issue of issues) {
    if (!targets.size || issue.project !== project.id) continue
    for (const link of testLinksOf(issue)) {
      const key = link.planId + ':' + link.caseId
      if (!targets.has(key)) continue
      const linked = defects.get(key) ?? new Map()
      linked.set(issue.id, issue)
      defects.set(key, linked)
    }
  }
  const runs = plans.flatMap(({ history }) => history.filter((run) => run.result && !run.legacy))
  const last = runs.reduce((time, run) => Math.max(time, run.executed), 0)
  const baselines = (project.baselines ?? []).filter((b) =>
    b.items.some((item) => item.id === version.id && item.version === version.version))
  return <section className="version-trace" aria-label="版本追溯">
    <strong>计划 {plans.length} · 执行 {runs.length} 次</strong>
    {!!last && <small>最近执行：{stamp(last)}</small>}
    {baselines.map((b) => <span key={b.id}>基线：{b.name} · {
      b.decisions.find((d) => d.sourceId === version.id)?.result ?? '待评审'
    }</span>)}
    {plans.map(({ plan, item, history }) => {
      const linked = Array.from(defects.get(plan.id + ':' + item.id)?.values() ?? [])
      return <details key={plan.id + ':' + item.id}>
        <summary>{plan.name} · {caseResults[item.result]} · {linked.length} 个缺陷</summary>
        <button className="link" onClick={() => { close(); selectPlan(plan.id) }}>打开计划</button>
        {linked.map((issue) => <button className="link" key={issue.id} onClick={() => { close(); open(issue.id) }}>
          {issueKey(issue.id)} · {statesFor(project.workflow)[issue.state]} · {issue.title}
        </button>)}
        <CaseHistory code={item.code} history={history} />
      </details>
    })}
  </section>
}

export function VersionHistory({ id, close, selectPlan, external }: TraceActions & { id: number; external: boolean }) {
  const { directory, project } = useApp()
  const [page, turn] = useState(1)
  const [version, select] = useState<number>()
  const { data, error, retry } = useLibraryPage({ id, page, size: 20 })
  const selected = data?.items.find((v) => v.version === version) ?? data?.items[0]
  return <Modal title="版本历史" close={close}>
    {!data ? <LibraryStatus error={error} retry={retry} /> : !selected ?
      <div className="empty">暂无历史版本</div> :
      <div className="library-versions">
        <div className="library-version-picker">
          {data.items.map((v) => <button key={v.version} aria-label={'查看版本 v' + v.version}
            aria-pressed={v.version === selected.version} onClick={() => select(v.version)}>
            v{v.version}
          </button>)}
        </div>
        {data.total > 20 && <LibraryPager data={data} size={20} turn={(n) => { turn(n); select(undefined) }} />}
        <strong>库 #{project.id} · {selected.code} · v{selected.version}</strong>
        <small>发布人：{memberName(directory, selected.author)} · {stamp(selected.updated)}</small>
        {!external && <VersionTrace key={selected.version} version={selected} selectPlan={selectPlan} close={close} />}
        <VersionFields item={selected} />
      </div>}
  </Modal>
}
