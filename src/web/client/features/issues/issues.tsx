import { useState, useEffect, useMemo } from 'react'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronLeft,
  ChevronDown,
  ChevronRight,
  Columns3,
  Download,
  Ellipsis,
  ExternalLink,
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
  canMove,
  environments,
  issueKey,
  modules,
  priorities,
  states,
  versions,
  tags,
} from '../../../../shared/workspace.mjs'
import { sampleChangeValues } from '../../../../shared/sample-change.mjs'
import { canChange, canCollaborate } from '../../../../shared/permissions.mjs'
import { pages, personal, personalFilters } from '../../core/navigation'
import { productModelText } from '../../../../shared/product-model.mjs'
import { relative, stamp } from '../../core/time'
import { targets, useApp, type Filter, type FilterField, type Issue, type Field } from '../../core/workspace'
import { IconButton, MenuItem, Popup } from '../../ui/controls'
import { display, fields, Picker } from '../../ui/issue-fields'
import { Metrics } from '../analytics/metrics'
import { Board } from './board'
import { filterIssues } from './filters'
import { ModelCaption, ModelCriterion, ProductModelMenu } from './product-model'
import { columns, useIssueView, ViewMenu, ViewSettings } from './view-controls'
import { pageSizes, sortKeys } from './views.mjs'
import './workflow-issues.css'

function sampleChangeCells(issue: Issue) {
  const { changed, content, verification } = sampleChangeValues(issue.sampleChange)
  return [changed, content, verification]
}

function useExport() {
  const { directory, project, toast } = useApp()
  return (issues: Issue[]) => {
    const names = new Map(directory.map((m) => [m.id, m.name]))
    const name = (id: number) => (id ? names.get(id) ?? '成员 #' + id : '未分配')
    const rows = [
      [...columns, '版本', '创建人', '创建时间', '产品型号', '样品是否变更', '变更内容', '验证类型', '描述', '环境', '标签'],
      ...issues.map((i) => [
        issueKey(i.id),
        i.title,
        'P' + i.priority + ' ' + priorities[i.priority],
        states[i.state],
        modules[i.module],
        name(i.owner),
        stamp(i.updated),
        versions[i.version],
        name(i.reporter),
        stamp(i.created),
        productModelText(i.productModel),
        ...sampleChangeCells(i),
        i.description,
        environments[i.environment],
        i.tags.map((id) => tags[id]).join('、'),
      ]),
    ]
    const csv = rows
      .map((row) =>
        row
          .map((cell) => '"' + (/^[\s=+@-]/.test(cell) ? "'" : '') + cell.replaceAll('"', '""') + '"')
          .join(','),
      )
      .join('\r\n')
    const url = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' }))
    const a = document.createElement('a')
    a.href = url
    a.download = project.name + '-缺陷清单.csv'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 5000)
    toast('已导出 ' + issues.length + ' 条缺陷')
  }
}
function TagOptions({ active, choose }: { active?: number; choose: (id: number) => void }) {
  const [query, search] = useState('')
  const choices = tags.map((tag, id) => ({ tag, id })).filter(({ tag }) => tag.includes(query.trim()))
  return <>
    <input className="project-search" type="search" placeholder="搜索标签" aria-label="搜索标签"
      value={query} onChange={(e) => search(e.target.value)} />
    {choices.map(({ tag, id }) => <MenuItem key={tag} selected={active === id}
      onClick={() => choose(active === id ? -1 : id)}>{tag}</MenuItem>)}
    {!choices.length && <div className="menu-label">没有匹配的标签</div>}
  </>
}

export function Issues({ page, initial, create }: { page: string; initial: Filter; create: () => void }) {
  const { issues, user, change, toast, go } = useApp()
  const editable = canCollaborate(user)
  const model = useIssueView(page, initial)
  const { view, patch, navigate, activeId } = model
  const { mode, filters, q, sort, asc, size, hidden, compact } = view
  const [pageNo, jump] = useState(1)
  const [selectedIds, select] = useState<number[]>([])
  const [updating, setUpdating] = useState(0)
  const [conflict, setConflict] = useState(false)
  const exportRows = useExport()
  const personalIndex = personal.indexOf(page)
  const metricIssues = useMemo(() => {
    const scope = personalIndex < 0 ? issues : issues.filter(personalFilters(user.id)[personalIndex])
    const criteria = { ...filters }
    delete criteria.state
    return filterIssues(scope, criteria, q)
  }, [issues, personalIndex, user.id, filters, q])
  const found = metricIssues
    .filter((i) => filters.state === undefined || i.state === filters.state)
    .sort((a, b) => {
      const res = sort === 'title' ? a.title.localeCompare(b.title, 'zh-CN') : a[sort] - b[sort]
      return asc ? res : -res
    })
  const max = Math.max(1, Math.ceil(found.length / size))
  const current = Math.min(pageNo, max)
  const visible = found.slice((current - 1) * size, current * size)
  // Live workspace updates can change revisions, move rows off this page or remove them from scope.
  const selection = visible.filter((i) => selectedIds.includes(i.id))
  const all = visible.length > 0 && selection.length === visible.length
  const exportLabel = selection.length ? '导出所选' : '导出'
  const batchStates = states
    .map((_, i) => i)
    .filter(
      (v) =>
        selection.some((i) => i.state !== v) && selection.every((i) => i.state === v || canMove(i, v, user)),
    )
  const ownerRequired = selection.some((i) => i.state === 1)
  useEffect(() => {
    if (selection.length !== selectedIds.length) select(selection.map((i) => i.id))
    if (pageNo !== current) jump(current)
  }, [selection, selectedIds, pageNo, current])
  const extra = [
    'module', 'version', 'environment', 'tag', 'reporter', 'sampleChanged', 'sampleVerification',
  ] as const
  const active = Object.keys(filters) as (keyof Filter)[]
  const details = active.filter((k) => k === 'productModel' || extra.some((v) => k === v))
  function clearPage() {
    select([])
    jump(1)
  }
  function reset() {
    if (tags.includes(page)) {
      navigate({ ...view, page: '缺陷管理', filters: {}, q: '' }, activeId)
      return
    }
    patch({ filters: {}, q: '' })
    clearPage()
  }
  function filter(field: FilterField, value: number) {
    const next = { ...filters }
    if (value < 0) delete next[field]
    else next[field] = value
    if (field === 'tag' && tags.includes(page)) {
      navigate({ ...view, page: value < 0 ? '缺陷管理' : tags[value], filters: next }, activeId)
      return
    }
    patch({ filters: next })
    clearPage()
  }
  function filterModel(value?: string) {
    const next = { ...filters }
    if (value === undefined) delete next.productModel
    else next.productModel = value
    patch({ filters: next })
    clearPage()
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
  async function batch(key: 'owner' | 'priority' | 'state', value: number) {
    if (!editable || updating || !selection.length) return
    const count = selection.filter((issue) => issue[key] !== value).length
    if (!count) return toast('所选缺陷的' + fields[key] + '已经是该值')
    setUpdating(count)
    try {
      // Validate every selected revision, even for rows that already have this value.
      const result = await change(
        { kind: 'edit', targets: targets(selection), fields: { [key]: value } },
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
        <h1>{page}</h1>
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
        {canChange(user, 'create') ? (
          <button className="btn primary" onClick={create}>
            <Plus size={18} />
            新建缺陷
          </button>
        ) : <span className="access-level">只读</span>}
      </div>
      <div className="issue-scopes" role="group" aria-label="项目缺陷范围">
        {[pages[1], ...personal].map((name, index) => <button key={name}
          aria-pressed={page === name || (!index && tags.includes(page))}
          onClick={() => { if (page !== name) go(name) }}>
          {index ? name : '全部'}<small>{index ? issues.filter(personalFilters(user.id)[index - 1]).length : issues.length}</small>
        </button>)}
        <Popup name="标签筛选" className="issue-tags" trigger={<>标签<ChevronDown size={14} /></>}>
          {(close) => <TagOptions active={filters.tag} choose={(id) => {
            close()
            if (page === pages[1] && id >= 0)
              navigate({ ...view, page: tags[id], filters: { ...filters, tag: id } }, activeId)
            else filter('tag', id)
          }} />}
        </Popup>
      </div>
      <Metrics
        issues={metricIssues}
        active={filters.state}
        choose={(v) => filter('state', v)}
        history={personalIndex < 0}
      />
      <div className="issue-tools">
        <div className="toolbar">
          <div className="search">
            <Search size={17} />
            <input
              aria-label="搜索缺陷"
              title="搜索标题、编号、描述、模块、标签或产品型号"
              placeholder="搜索缺陷标题或编号"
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
                }}
              />
            )}
          </div>
          <div className="filters">
            {(['state', 'priority', 'owner'] as const).map((k) => (
              <Picker key={k} field={k} value={filters[k]} filter onChange={(v) => filter(k, v)} />
            ))}
            <Popup
              name="更多筛选"
              tip="更多筛选"
              wide={288}
              className={'btn more' + (details.length ? ' chosen' : '')}
              trigger={
                <>
                  <Funnel size={15} />
                  <span>更多筛选</span>
                  {details.length > 0 && details.length}
                </>
              }
            >
              {(close) => (
                <div className="more-panel">
                  <strong>更多筛选</strong>
                  {extra.map((k) => (
                    <label key={k}>
                      {fields[k]}
                      <Picker
                        field={k}
                        value={filters[k]}
                        filter
                        onChange={(v) => {
                          filter(k, v)
                          close()
                        }}
                      />
                    </label>
                  ))}
                  <label>
                    产品型号
                    <ProductModelMenu
                      filter
                      value={filters.productModel}
                      onChange={(value) => {
                        filterModel(value)
                        close()
                      }}
                    />
                  </label>
                </div>
              )}
            </Popup>
          </div>
          <div className="grow" />
          <ViewMenu model={model} />
          <div className="switcher">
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
          </div>
          <ViewSettings model={model} reset={clearPage} />
        </div>
      </div>
      {(active.length > 0 || q) && (
        <div className="applied">
          <span>找到 {found.length} 条</span>
          {active.map((f) => (
            <button key={f} onClick={() => f === 'productModel' ? filterModel() : filter(f, -1)}>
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
          {editable && (['owner', 'priority', 'state'] as const).map((k) =>
            k === 'state' && !batchStates.length ? null : (
              <Picker
                key={k}
                field={k}
                label={'批量修改' + fields[k]}
                choices={k === 'state' ? batchStates : undefined}
                ownerRequired={ownerRequired}
                onChange={(v) => batch(k, v)}
              />
            ),
          )}
          <div className="grow" />
          <IconButton name="取消选择" icon={X} onClick={() => select([])} />
        </div>
      )}
      {mode === '列表' ? (
        <section className={'list-frame' + (compact ? ' dense' : '')}>
          <div className="table-wrap">
            <table>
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
                  {columns.map((col, k) => {
                    const key = sortKeys[k]
                    const Icon = sort === key ? (asc ? ArrowUp : ArrowDown) : ArrowUpDown
                    return hidden.includes(key) ? null : (
                      <th
                        key={col}
                        className={'col-' + key}
                        aria-sort={sort === key ? (asc ? 'ascending' : 'descending') : undefined}
                      >
                        <button
                          onClick={() => {
                            patch({ sort: key, asc: sort === key ? !asc : key !== 'updated' })
                            clearPage()
                          }}
                        >
                          {col}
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
                    hidden={hidden}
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
              {q || active.length ? (
                '暂无符合条件的缺陷'
              ) : personalIndex >= 0 ? (
                <>
                  暂无{page}缺陷
                  <button className="link" onClick={() => go('缺陷管理')}>
                    查看全部缺陷
                  </button>
                </>
              ) : (
                <>
                  当前项目暂无缺陷
                  <button className="link" onClick={create}>
                    创建首条缺陷
                  </button>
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
          </div>
        </section>
      ) : (
        <Board
          items={found}
          filters={filters}
          q={q}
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

function Row({
  item: i,
  hidden,
  checked,
  disabled,
  toggle,
}: {
  item: Issue
  hidden: string[]
  checked: boolean
  disabled: boolean
  toggle: () => void
}) {
  const { open, change, user } = useApp()
  const comments = i.history.filter((h) => h.text).length
  const watching = i.followers.includes(user.id)
  const update = (k: Exclude<Field, 'reporter'>, v: number) =>
    change({ kind: 'edit', targets: targets([i]), fields: { [k]: v } }, '已更新 ' + issueKey(i.id))
  function openRow() {
    open(i.id)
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
      {!hidden.includes('id') && <td className="col-id">{issueKey(i.id)}</td>}
      <td className="col-title">
        <div>
          <button title={i.title} className="truncate">
            {i.title}
          </button>
          {comments > 0 && (
            <span className="comments">
              <MessageSquare size={13} />
              {comments}
            </span>
          )}
        </div>
        <ModelCaption value={i.productModel} />
      </td>
      {(['priority', 'state', 'module', 'owner'] as const).map(
        (k) =>
          !hidden.includes(k) && (
            <td className={'col-' + k} key={k}>
              <Picker
                field={k}
                value={i[k]}
                className="quick"
                onChange={(v) => update(k, v)}
                label={issueKey(i.id) + ' ' + fields[k]}
                ownerRequired={i.state === 1}
                choices={
                  k === 'state'
                    ? states.map((_, x) => x).filter((s) => i.state === s || canMove(i, s, user))
                    : undefined
                }
                trigger={display(k, i[k])}
              />
            </td>
          ),
      )}
      {!hidden.includes('updated') && (
        <td className="col-updated" title={stamp(i.updated)}>
          {relative(i.updated)}
        </td>
      )}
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
              {canCollaborate(user) && i.owner !== user.id && (
                <MenuItem
                  onClick={() => {
                    close()
                    update('owner', user.id)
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
