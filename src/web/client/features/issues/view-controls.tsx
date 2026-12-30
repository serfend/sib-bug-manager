import { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { BrowseMemory, useBrowse } from '../../core/journey'
import { createPortal } from 'react-dom'
import {
  ArrowDown,
  ArrowUp,
  Bookmark,
  Check,
  ChevronDown,
  CloudUpload,
  Columns3,
  List,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react'
import { statesFor } from '../../../../shared/workspace.mjs'
import { legacyNames, pageTag, tagsFor, tagTitle } from '../../../../shared/issue-tags.mjs'
import type { Project } from '../../../../shared/workspace-types'
import { storageKey } from '../../core/api'
import { pages, personal } from '../../core/navigation'
import { useApp, type Filter } from '../../core/workspace'
import { IconButton, MenuItem, Modal, Popup } from '../../ui/controls'
import { display, fields } from '../../ui/issue-fields'
import { nameError, nameLimit, parseViews, sameView, viewKey } from './views.mjs'
import { baseKeys, columnLabels, columnsFor, defaultAsc, planPinned, scopes } from './columns.mjs'
import { ColumnDialog } from './column-dialog'
import { ModelCriterion } from './product-model'
import { usePristineEntry } from './view-preferences'
import { useCloudViews } from './shared-views'

type Columns = ReturnType<typeof columnsFor>
export type SortKey = keyof typeof columnLabels
export type View = {
  scope?: (typeof scopes)[number]
  query?: string
  order?: SortKey[]
  pinned?: SortKey[]
  planId?: number
  page: string
  filters: Filter
  q: string
  mode: '列表' | '看板'
  sort: SortKey
  asc: boolean
  hidden: SortKey[]
  compact: boolean
  size: number
}
export type Saved = { id: string; name: string; view: View; scope?: 'personal' | 'team' }
const sources = [pages[1], pages[5], ...personal, ...legacyNames]

function defaults({ sortKeys, extraKeys }: Columns, page = pages[1], filters: Filter = {}, mode: View['mode'] = '列表'): View {
  return { page, filters, mode, q: '', sort: 'updated', asc: false, hidden: extraKeys, order: sortKeys, compact: false, size: 10 }
}

function planView(columns: Columns, planId?: number): View {
  return { ...defaults(columns, pages[5]), planId, size: 50, sort: 'id', asc: true, pinned: planPinned, hidden: columns.planHidden }
}

// go() remounts Issues with the exact Filter object. Associate the rest of the
// navigation with that object, without adding fields to the issue predicate.
const routes = new WeakMap<Filter, { key: string; view: View; baseline?: Saved }>()

export function useIssueView(page: string, initial: Filter, preferredPlan?: number) {
  const { user, project, go, visitPlan } = useApp()
  const columns = columnsFor(project.defectProfile)
  const key = storageKey(viewKey(user.id, project.id))
  const route = routes.get(initial)
  const entry = route?.key === key && route.view.page === page ? route : undefined
  const pristine = usePristineEntry(initial)
  const touched = useRef(useContext(BrowseMemory)?.has('view:' + key) ?? false)
  const canDefault = () => !route && page === pages[1] && !preferredPlan && !touched.current && pristine()
  const [baseline, activate] = useBrowse('baseline:' + key, entry?.baseline)
  const [view, setView] = useBrowse('view:' + key, () => {
    if (entry) return entry.view
    // A permissions change can remount this page in another project with the old route.
    const filters = route && route.key !== key
      ? (pageTag(page) >= 0 ? { tag: pageTag(page) } : {})
      : { ...initial }
    if (page === pages[5]) {
      const only = project.testPlans?.length === 1 ? project.testPlans[0].id : undefined
      return { ...planView(columns, preferredPlan ?? only), filters }
    }
    return defaults(columns, page, filters, sessionStorage.getItem(key + '.mode') === '看板' ? '看板' : '列表')
  })
  useEffect(() => {
    sessionStorage.setItem(key + '.mode', view.mode)
  }, [key, view.mode])

  const firstPlan = preferredPlan ?? (project.testPlans?.length === 1 ? project.testPlans[0].id : undefined)
  useEffect(() => {
    if (page === pages[5] && !view.planId && firstPlan) setView(planView(columns, firstPlan))
  }, [page, firstPlan, view.planId, columns])

  function open(next: View, source?: Saved) {
    const filters = { ...next.filters }
    routes.set(filters, { key, view: next, baseline: source })
    if (next.planId) return visitPlan({ project: project.id, plan: next.planId, tab: 1, filter: filters })
    go(next.page, filters)
  }
  // Changing a tag can remount the page without adopting a newer saved view.
  function navigate(next: View, id?: string) {
    open(next, id === baseline?.id ? baseline : undefined)
  }
  function apply(record?: Saved, automatic = false) {
    open(record?.view ?? (view.planId ? planView(columns, view.planId) : defaults(columns)), record)
    if (!automatic) requestAnimationFrame(() => {
      if (document.activeElement === document.body) {
        document.querySelector<HTMLButtonElement>('main .view-toggle')?.focus({ preventScroll: true })
      }
    })
  }
  function patch(changes: Partial<View>) {
    touched.current = true
    setView((prev) => ({ ...prev, ...changes }))
  }
  const [plans, remember] = useBrowse('planViews:' + key, () => new Map<number, { view: View; baseline?: Saved }>())
  const selectPlan = (id: number) => {
    if (view.planId) remember(new Map(plans).set(view.planId, { view, baseline }))
    const previous = plans.get(id)
    setView(previous?.view ?? planView(columns, id))
    activate(previous?.baseline)
  }
  return { key, view, columns, patch, navigate, apply, selectPlan, activeId: baseline?.id, baseline, activate, canDefault }
}

export type ViewModel = ReturnType<typeof useIssueView>
type Editor = { action: '保存为新视图' } | { action: '重命名视图' | '删除视图'; target: Saved }

function read(key: string, { workflow, defectProfile: profile, tagCatalog, versionCatalog }: Project): Saved[] {
  try {
    const { sortKeys, extraKeys } = columnsFor(profile)
    // Normalize the baseline and current view together; old snapshots only knew seven columns.
    return parseViews(localStorage.getItem(key), sources, workflow, profile, tagCatalog, versionCatalog).map((record: Saved) => {
      const { view } = record
      if (view.order) return record
      const hidden = [...new Set([...view.hidden, ...extraKeys])]
      return { ...record, view: { ...view, order: sortKeys, hidden } }
    })
  } catch {
    return []
  }
}

const pinEvent = 'sib:view-shortcuts'
type Shortcut = { id: string; name: string; record?: Saved }

function useShortcuts() {
  const { project, user, toast } = useApp()
  const key = storageKey(viewKey(user.id, project.id))
  const storage = key + '.shortcuts'
  const [revision, refresh] = useState(0)
  useEffect(() => {
    function sync(e: Event) {
      if (!(e instanceof StorageEvent) || !e.key || e.key === key || e.key === storage) refresh((v) => v + 1)
    }
    window.addEventListener(pinEvent, sync)
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener(pinEvent, sync)
      window.removeEventListener('storage', sync)
    }
  }, [key, storage])
  function load() {
    const entries = new Map<string, Shortcut>()
    try {
      const ids = JSON.parse(localStorage.getItem(storage) ?? '[]')
      if (!Array.isArray(ids) || !ids.length) return entries
      const saved = read(key, project)
      for (const id of ids.slice(0, 2)) {
        if (personal.includes(id) || tagsFor(project.tagCatalog)[pageTag(id)])
          entries.set(id, { id, name: tagTitle(id, project.tagCatalog) })
        else {
          const record = saved.find((s) => s.id === id)
          const plan = record?.view.planId
          if (record && (!plan || project.testPlans?.some((p) => p.id === plan)))
            entries.set(id, { id, name: record.name, record })
        }
      }
    } catch { /* Unavailable device storage must not block project navigation. */ }
    return entries
  }
  const entries = useMemo(load, [key, project, revision])
  function toggle(id: string) {
    const latest = load()
    const adding = !latest.delete(id)
    if (adding && latest.size === 2) return toast('每个项目可固定两项，请先取消一项')
    const ids = [...latest.keys()]
    if (adding) ids.push(id)
    try {
      localStorage.setItem(storage, JSON.stringify(ids))
      window.dispatchEvent(new Event(pinEvent))
      toast(adding ? '已固定到当前项目的快捷访问' : '已取消固定')
    } catch { toast('无法保存快捷访问，请检查本机存储权限') }
  }
  return { key, entries, toggle }
}

export function PinView({ model }: { model: ViewModel }) {
  const { project } = useApp()
  const { entries, toggle } = useShortcuts()
  const { view, baseline } = model
  const id = baseline ? !baseline.scope && baseline.id :
    (personal.includes(view.page) || pageTag(view.page) >= 0) && view.page
  if (!id) return null
  const pinned = entries.has(id)
  return <IconButton name={(pinned ? '取消固定 ' : '固定到快捷访问 ') + (baseline?.name ?? tagTitle(view.page, project.tagCatalog))}
    icon={pinned ? PinOff : Pin} onClick={() => toggle(id)} aria-pressed={pinned} />
}

export function useViewShortcuts() {
  const { go, project, visitPlan } = useApp()
  const { key, entries, toggle } = useShortcuts()
  if (!entries.size) return null
  function open({ record, id }: Shortcut) {
    if (!record) return go(id, pageTag(id) >= 0 ? { tag: pageTag(id) } : {})
    const filter = { ...record.view.filters }
    routes.set(filter, { key, view: record.view, baseline: record })
    if (record.view.planId) return visitPlan({ project: project.id, plan: record.view.planId, tab: 1, filter })
    go(record.view.page, filter)
  }
  return <>
    {[...entries.values()].map((item) => <div className="work-nav shortcut" key={item.id}>
      <button onClick={() => open(item)} aria-label={'快捷访问 ' + item.name} title={item.name}>
        <Bookmark /><span className="truncate">{item.name}</span>
      </button>
      <IconButton name={'从快捷访问移除 ' + item.name} icon={PinOff} onClick={() => toggle(item.id)} />
    </div>)}
  </>
}

export function ViewMenu({ model }: { model: ViewModel }) {
  const { key, view, apply, activeId, baseline, activate } = model
  const { toast, project } = useApp()
  const [saved, setSaved] = useState(() => read(key, project))
  const [editor, edit] = useState<Editor>()
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const cloud = useCloudViews(model, (view) => <ViewSummary view={view} />)
  const active = baseline?.scope ? cloud.active : saved.find((v) => v.id === activeId)
  const dirty = baseline && !sameView(baseline.view, view)
  const changed = baseline && active && !sameView(baseline.view, active.view)
  const suffix = dirty ? '（未保存）' : changed ? '（有更新）' : ''
  const target = editor && 'target' in editor ? editor.target : undefined
  const deleting = editor?.action === '删除视图'

  useEffect(() => {
    function sync(e: StorageEvent) {
      if (e.key === key || e.key === null) setSaved(read(key, project))
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [key, project])

  function write(next: Saved[], message: string) {
    try {
      localStorage.setItem(key, JSON.stringify(next))
    } catch {
      toast('无法保存视图，请检查本机存储空间或权限')
      return false
    }
    setSaved(next)
    window.dispatchEvent(new Event(pinEvent))
    toast(message)
    return true
  }
  function start(next: Editor) {
    setError('')
    setName('target' in next ? next.target.name : '')
    edit(next)
  }
  function update() {
    if (!baseline) return
    const latest = read(key, project)
    const current = latest.find((v) => v.id === baseline.id)
    if (!current || !sameView(current.view, baseline.view)) {
      setSaved(latest)
      toast(current ? '视图已被更改，请重新应用最新视图或保存为新视图' : '视图已被删除，请保存为新视图')
      return
    }
    const next = { ...current, view }
    const records = latest.map((v) => (v.id === current.id ? next : v))
    if (write(records, '已更新视图')) activate(next)
  }
  function submit() {
    const latest = read(key, project)
    if (target) {
      const current = latest.find((v) => v.id === target.id)
      if (!current || current.name !== target.name || (deleting && !sameView(current.view, target.view))) {
        setSaved(latest)
        if (!current) setError('视图已被删除')
        else if (deleting) setError('视图已被更改，未删除。请取消后重新应用最新视图，再确认删除。')
        else setError('视图已被更改，请重新打开')
        return
      }
    }
    if (deleting && target) {
      if (
        !write(
          latest.filter((v) => v.id !== target.id),
          '已删除视图',
        )
      )
        return
      if (activeId === target.id) activate(undefined)
    } else {
      const problem = nameError(name, latest, target?.id)
      if (problem) {
        setError(problem)
        return
      }
      if (target) {
        const next = latest.map((v) => (v.id === target.id ? { ...v, name: name.trim() } : v))
        if (!write(next, '已重命名视图')) return
      } else {
        const id = Date.now().toString(36) + Math.random().toString(36).slice(2)
        const next = { id, name: name.trim(), view }
        if (!write([next, ...latest], '已保存视图')) return
        activate(next)
      }
    }
    edit(undefined)
  }

  return (
    <>
      <Popup
        name="自定义视图"
        tip={(active?.name ?? '自定义视图') + suffix}
        className={'btn view-toggle' + (active ? ' chosen' : '')}
        wide={364}
        align="right"
        trigger={
          <>
            <Bookmark size={16} fill={active ? 'currentColor' : 'none'} />
            <span className="truncate">{active?.name ?? '已保存视图'}</span>
            {dirty && <i aria-label="未保存" />}
            <ChevronDown size={14} />
          </>
        }
      >
        {(close) => (
          <div className="view-menu">
            <MenuItem
              onClick={() => {
                close()
                apply()
              }}
            >
              <RotateCcw size={15} />
              默认视图
            </MenuItem>
            {cloud.menu(close)}
            <div className="menu-label">
              本机视图 <small>仅此设备</small>
            </div>
            {saved.map((v) => {
              const Icon = v.view.mode === '列表' ? List : Columns3
              const selected = !baseline?.scope && v.id === activeId
              return (
                <div key={v.id} className={'view-item' + (selected ? ' selected' : '')}>
                  <button
                    className="view-apply"
                    aria-label={v.name}
                    aria-pressed={selected}
                    title={v.name}
                    onClick={() => {
                      close()
                      apply(v)
                    }}
                  >
                    <Icon size={16} />
                    <span className="grow">
                      <strong className="truncate">{v.name}</strong>
                      <small>
                        {tagTitle(v.view.page, project.tagCatalog)} · {v.view.mode}
                        {selected && dirty && ' · 未保存'}
                      </small>
                    </span>
                    {selected && <Check size={15} />}
                  </button>
                  {cloud.available && <IconButton name={'同步到账号 ' + v.name} icon={CloudUpload}
                    onClick={() => { close(); cloud.copy(v) }} />}
                  <IconButton
                    name={'重命名 ' + v.name}
                    icon={Pencil}
                    onClick={() => {
                      close()
                      start({ action: '重命名视图', target: v })
                    }}
                  />
                  <IconButton
                    name={'删除 ' + v.name}
                    icon={Trash2}
                    onClick={() => {
                      close()
                      start({ action: '删除视图', target: v })
                    }}
                  />
                </div>
              )
            })}
            <div className="view-actions">
              {baseline && (!baseline.scope || cloud.available) && (!active || changed) && (
                <div className="menu-label" role="status">
                  {active ? '当前视图有更新，重新选择可应用最新条件' : '视图已被删除，当前条件可保存为新视图'}
                </div>
              )}
              {active && dirty && !baseline.scope && (
                <MenuItem
                  onClick={() => {
                    close()
                    update()
                  }}
                >
                  <Save size={15} />
                  更新当前视图
                </MenuItem>
              )}
              <MenuItem
                onClick={() => {
                  close()
                  start({ action: '保存为新视图' })
                }}
              >
                <Plus size={16} />
                保存为新视图
              </MenuItem>
            </div>
          </div>
        )}
      </Popup>
      {cloud.dialog}
      {editor &&
        createPortal(
          <Modal
            small
            title={editor.action}
            close={() => edit(undefined)}
            footer={
              <>
                <button className="btn" onClick={() => edit(undefined)}>
                  取消
                </button>
                <button
                  type="submit"
                  form="view-editor"
                  disabled={deleting && !!error}
                  className={deleting ? 'btn view-delete' : 'btn primary'}
                >
                  {deleting ? '删除' : '保存'}
                </button>
              </>
            }
          >
            <form
              id="view-editor"
              onSubmit={(e) => {
                e.preventDefault()
                submit()
              }}
            >
              {deleting ? (
                <div>确定删除视图「{name}」吗？项目中的缺陷不受影响。</div>
              ) : (
                <>
                  <label className="field">
                    视图名称
                    <input
                      autoFocus
                      maxLength={nameLimit}
                      value={name}
                      placeholder={'例如：本周' + statesFor(project.workflow)[2]}
                      onChange={(e) => {
                        setName(e.target.value)
                        setError('')
                      }}
                    />
                  </label>
                  {!target && <ViewSummary view={view} />}
                </>
              )}
              {error && <div role="alert">{error}</div>}
            </form>
          </Modal>,
          document.body,
        )}
    </>
  )
}

function ViewSummary({ view }: { view: View }) {
  const { project } = useApp()
  return (
    <div className="view-summary">
      {tagTitle(view.page, project.tagCatalog)} · {view.mode} · {columnLabels[view.sort]}
      {view.asc ? '升序' : '降序'}
      {view.q && (
        <div className="truncate" title={view.q}>
          搜索（{view.scope ?? '全部'}）：{view.q}
        </div>
      )}
      {view.query && <div>{view.query}</div>}
      <div className="view-criteria">
        {(Object.keys(view.filters) as (keyof Filter)[]).map((field) =>
          field === 'tag' && pageTag(view.page) >= 0 ? null : (
            <span key={field}>
              {field === 'productModel' ? (
                <ModelCriterion value={view.filters[field]!} />
              ) : (
                <>{fields[field]}：{display(field, view.filters[field]!)}</>
              )}
            </span>
          ),
        )}
      </div>
    </div>
  )
}

export function ViewSettings({ model, reset }: { model: ViewModel; reset: () => void }) {
  const [editing, edit] = useState(false)
  const {
    view: { mode, sort, asc, hidden, compact },
    patch,
  } = model
  const Direction = asc ? ArrowUp : ArrowDown
  return (
    <>
    <Popup
      name={mode + '设置'}
      tip={mode + '设置'}
      align="right"
      wide={196}
      className="btn square settings"
      trigger={<SlidersHorizontal size={16} />}
    >
      {(close) => (
        <>
          <div className="view-sort">
            排序
            <select
              aria-label="排序字段"
              value={sort}
              onChange={(e) => {
                const key = e.target.value as SortKey
                patch({ sort: key, asc: defaultAsc(key) })
                reset()
              }}
            >
              {model.columns.sortKeys.map((key) => (
                <option key={key} value={key}>
                  {columnLabels[key]}
                </option>
              ))}
            </select>
            <IconButton
              name={asc ? '切换为降序' : '切换为升序'}
              icon={Direction}
              onClick={() => {
                patch({ asc: !asc })
                reset()
              }}
            />
          </div>
          {mode === '列表' && (
            <>
              <hr />
              <div className="menu-label">显示列</div>
              {baseKeys.map(
                (key) =>
                  key !== 'title' && (
                    <div key={key} className={'view-column-' + key}>
                      <MenuItem
                        selected={!hidden.includes(key)}
                        onClick={() =>
                          patch({
                            pinned: model.view.pinned?.filter((k) => k !== key),
                            hidden: hidden.includes(key) ? hidden.filter((k) => k !== key) : [...hidden, key],
                          })
                        }
                      >
                        <span>{columnLabels[key]}</span>
                      </MenuItem>
                    </div>
                  ),
              )}
              <MenuItem onClick={() => { close(); edit(true) }}>
                <Columns3 size={15} />字段设置
              </MenuItem>
              <hr />
              <MenuItem selected={compact} onClick={() => patch({ compact: !compact })}>
                <span>紧凑模式</span>
              </MenuItem>
            </>
          )}
        </>
      )}
    </Popup>
    {editing && createPortal(<ColumnDialog model={model} close={() => edit(false)} />, document.body)}
    </>
  )
}
