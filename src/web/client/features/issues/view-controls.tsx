import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowDown,
  ArrowUp,
  Bookmark,
  Check,
  ChevronDown,
  Columns3,
  List,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react'
import { tags } from '../../../../shared/workspace.mjs'
import { storageKey } from '../../core/api'
import { pages, personal } from '../../core/navigation'
import { useApp, type Filter } from '../../core/workspace'
import { IconButton, MenuItem, Modal, Popup } from '../../ui/controls'
import { display, fields } from '../../ui/issue-fields'
import { nameError, nameLimit, parseViews, sameView, sortKeys, viewKey } from './views.mjs'
import { ModelCriterion } from './product-model'

export const columns = ['编号', '缺陷标题', '优先级', '状态', '所属模块', '负责人', '更新时间']
type SortKey = (typeof sortKeys)[number]
type View = {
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
type Saved = { id: string; name: string; view: View }
const sources = [pages[1], ...personal, ...tags]

function defaults(page = pages[1], filters: Filter = {}, mode: View['mode'] = '列表'): View {
  return { page, filters, mode, q: '', sort: 'updated', asc: false, hidden: [], compact: false, size: 10 }
}

// go() remounts Issues with the exact Filter object. Associate the rest of the
// navigation with that object, without adding fields to the issue predicate.
const routes = new WeakMap<Filter, { key: string; view: View; baseline?: Saved }>()

export function useIssueView(page: string, initial: Filter) {
  const { user, project, go } = useApp()
  const key = storageKey(viewKey(user.id, project.id))
  const route = routes.get(initial)
  const entry = route?.key === key && route.view.page === page ? route : undefined
  const [baseline, activate] = useState(entry?.baseline)
  const [view, setView] = useState(() => {
    if (entry) return entry.view
    // A permissions change can remount this page in another project with the old route.
    const filters = { ...initial }
    if (route && route.key !== key) delete filters.productModel
    return defaults(page, filters, sessionStorage.getItem(key + '.mode') === '看板' ? '看板' : '列表')
  })
  useEffect(() => {
    sessionStorage.setItem(key + '.mode', view.mode)
  }, [key, view.mode])

  function open(next: View, source?: Saved) {
    const filters = { ...next.filters }
    routes.set(filters, { key, view: next, baseline: source })
    go(next.page, filters)
  }
  // Changing a tag can remount the page without adopting a newer saved view.
  function navigate(next: View, id?: string) {
    open(next, id === baseline?.id ? baseline : undefined)
  }
  function apply(record?: Saved) {
    open(record?.view ?? defaults(), record)
  }
  function patch(changes: Partial<View>) {
    setView((prev) => ({ ...prev, ...changes }))
  }
  return { key, view, patch, navigate, apply, activeId: baseline?.id, baseline, activate }
}

type ViewModel = ReturnType<typeof useIssueView>
type Editor = { action: '保存为新视图' } | { action: '重命名视图' | '删除视图'; target: Saved }

function read(key: string): Saved[] {
  try {
    return parseViews(localStorage.getItem(key), sources)
  } catch {
    return []
  }
}

export function ViewMenu({ model }: { model: ViewModel }) {
  const { key, view, apply, activeId, baseline, activate } = model
  const { toast } = useApp()
  const [saved, setSaved] = useState(() => read(key))
  const [editor, edit] = useState<Editor>()
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const active = saved.find((v) => v.id === activeId)
  const dirty = baseline && !sameView(baseline.view, view)
  const changed = baseline && active && !sameView(baseline.view, active.view)
  const suffix = dirty ? '（未保存）' : changed ? '（有更新）' : ''
  const target = editor && 'target' in editor ? editor.target : undefined
  const deleting = editor?.action === '删除视图'

  useEffect(() => {
    function sync(e: StorageEvent) {
      if (e.key === key || e.key === null) setSaved(read(key))
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [key])

  function write(next: Saved[], message: string) {
    try {
      localStorage.setItem(key, JSON.stringify(next))
    } catch {
      toast('无法保存视图，请检查本机存储空间或权限')
      return false
    }
    setSaved(next)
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
    const latest = read(key)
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
    const latest = read(key)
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
        wide={324}
        align="right"
        trigger={
          <>
            <Bookmark size={16} fill={active ? 'currentColor' : 'none'} />
            <span className="truncate">{active?.name ?? '视图'}</span>
            {dirty && <i aria-label="未保存" />}
            <ChevronDown size={14} />
          </>
        }
      >
        {(close) => (
          <div className="view-menu">
            <div className="menu-label">
              个人视图 <small>仅此设备</small>
            </div>
            <MenuItem
              onClick={() => {
                close()
                apply()
              }}
            >
              <RotateCcw size={15} />
              默认视图
            </MenuItem>
            {saved.map((v) => {
              const Icon = v.view.mode === '列表' ? List : Columns3
              const selected = v.id === activeId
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
                        {v.view.page} · {v.view.mode}
                        {selected && dirty && ' · 未保存'}
                      </small>
                    </span>
                    {selected && <Check size={15} />}
                  </button>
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
              {baseline && (!active || changed) && (
                <div className="menu-label" role="status">
                  {active ? '当前视图有更新，重新选择可应用最新条件' : '视图已被删除，当前条件可保存为新视图'}
                </div>
              )}
              {active && dirty && (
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
                      placeholder="例如：本周待验证"
                      onChange={(e) => {
                        setName(e.target.value)
                        setError('')
                      }}
                    />
                  </label>
                  {!target && (
                    <div className="view-summary">
                      {view.page} · {view.mode} · {columns[sortKeys.indexOf(view.sort)]}
                      {view.asc ? '升序' : '降序'}
                      {view.q && (
                        <div className="truncate" title={view.q}>
                          搜索：{view.q}
                        </div>
                      )}
                      <div className="view-criteria">
                        {(Object.keys(view.filters) as (keyof Filter)[]).map((field) =>
                          field === 'tag' && tags.includes(view.page) ? null : (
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
                  )}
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

export function ViewSettings({ model, reset }: { model: ViewModel; reset: () => void }) {
  const {
    view: { mode, sort, asc, hidden, compact },
    patch,
  } = model
  const Direction = asc ? ArrowUp : ArrowDown
  return (
    <Popup
      name={mode + '设置'}
      tip={mode + '设置'}
      align="right"
      wide={196}
      className="btn square settings"
      trigger={<SlidersHorizontal size={16} />}
    >
      {() => (
        <>
          <div className="view-sort">
            排序
            <select
              aria-label="排序字段"
              value={sort}
              onChange={(e) => {
                const key = e.target.value as SortKey
                patch({ sort: key, asc: key !== 'updated' })
                reset()
              }}
            >
              {sortKeys.map((key, i) => (
                <option key={key} value={key}>
                  {columns[i]}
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
              {sortKeys.map(
                (key, i) =>
                  key !== 'title' && (
                    <div key={key} className={'view-column-' + key}>
                      <MenuItem
                        selected={!hidden.includes(key)}
                        onClick={() =>
                          patch({
                            hidden: hidden.includes(key) ? hidden.filter((k) => k !== key) : [...hidden, key],
                          })
                        }
                      >
                        <span>{columns[i]}</span>
                      </MenuItem>
                    </div>
                  ),
              )}
              <hr />
              <MenuItem selected={compact} onClick={() => patch({ compact: !compact })}>
                <span>紧凑模式</span>
              </MenuItem>
            </>
          )}
        </>
      )}
    </Popup>
  )
}
