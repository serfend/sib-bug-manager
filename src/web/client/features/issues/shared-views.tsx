import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Check, CloudUpload, Columns3, Copy, List, Pencil, RefreshCw, Save, Star, Trash2, UsersRound } from 'lucide-react'
import { isAdmin } from '../../../../shared/permissions.mjs'
import { validSharedView } from '../../../../shared/view-schema.mjs'
import { tagTitle } from '../../../../shared/issue-tags.mjs'
import { useApp, type Project } from '../../core/workspace'
import { IconButton, MenuItem, Modal } from '../../ui/controls'
import type { Saved, View, ViewModel } from './view-controls'
import { nameError, nameLimit, restoreColumns, sameView } from './views.mjs'
import { preference, PreferenceError } from './view-preferences'
import './shared-views.css'

type Scope = 'personal' | 'team'
type Group = { rev: number; views: Saved[]; defaultId: string | null }
type Snapshot = Record<Scope, Group>
type Draft = { scope: Scope; rev: number } & (
  { action: 'create'; source?: Saved } |
  { action: 'rename' | 'remove' | 'replace'; target: Saved }
)

function snapshot(data: Snapshot, project: Project): Snapshot {
  function read(scope: Scope) {
    const group = data[scope]
    if (!Number.isSafeInteger(group?.rev) || group.rev < 0 || !Array.isArray(group.views))
      throw new PreferenceError('无法读取视图，请刷新重试')
    const views: Saved[] = []
    for (const row of group.views) {
      if (typeof row?.id !== 'string' || !row.id || typeof row.name !== 'string' || nameError(row.name, views) ||
        !validSharedView(row.view, project)) continue
      views.push({ id: row.id, name: row.name, view: restoreColumns(row.view), scope })
    }
    return { ...group, views }
  }
  return { personal: read('personal'), team: read('team') }
}

const label = { personal: '个人', team: '团队' }
const message = (error: unknown) => error instanceof Error ? error.message : '同步失败，请重试'

export function useCloudViews(model: ViewModel, summary: (view: View) => ReactNode) {
  const { project, user, toast } = useApp()
  const { baseline, view, activate } = model
  const [data, setData] = useState<Snapshot>()
  const [loading, setLoading] = useState(true)
  const [problem, report] = useState('')
  const [busy, saving] = useState(false)
  const [draft, edit] = useState<Draft>()
  const [error, warn] = useState('')
  const [name, setName] = useState('')
  const serial = useRef(0)
  const admin = isAdmin(user)
  const active = baseline?.scope && data?.[baseline.scope].views.find((row) => row.id === baseline.id)
  const available = !!data && !problem && !busy && !loading

  async function refresh(initial = false) {
    const ticket = ++serial.current
    setLoading(true)
    try {
      const latest = snapshot(await preference(user.id, project.id), project)
      if (ticket !== serial.current) return
      setData(latest)
      report('')
      if (initial && model.canDefault()) {
        const find = (group: Group) => group.views.find((item) => item.id === group.defaultId)
        const preferred = find(latest.personal) ?? find(latest.team)
        if (preferred) model.apply(preferred, true)
      }
    } catch (error) {
      if (ticket !== serial.current) return
      report(message(error))
      setData(undefined)
    } finally {
      if (ticket === serial.current) setLoading(false)
    }
  }

  useEffect(() => {
    void refresh(true)
    return () => { serial.current++ }
  }, [model.key])

  async function commit(scope: Scope, rev: number, change: object, success: string) {
    if (busy) return
    const ticket = ++serial.current
    saving(true)
    setLoading(false)
    warn('')
    try {
      const latest = snapshot(await preference(user.id, project.id, { ...change, scope, rev }), project)
      if (ticket !== serial.current) return
      setData(latest)
      report('')
      toast(success)
      return latest[scope]
    } catch (error) {
      if (ticket !== serial.current) return
      if (draft) warn(message(error))
      else toast(message(error))
      if (error instanceof PreferenceError && [401, 403, 409].includes(error.status)) {
        saving(false)
        void refresh()
      }
    } finally {
      if (ticket === serial.current) saving(false)
    }
  }

  function start(next: Draft) {
    warn('')
    setName('target' in next ? next.target.name : next.source?.name ?? '')
    edit(next)
  }
  function copy(source: Saved) {
    if (data) start({ action: 'create', scope: 'personal', rev: data.personal.rev, source })
  }

  async function submit() {
    if (!draft || !data || !available) return
    const { scope, action, rev } = draft
    const group = data[scope]
    const target = 'target' in draft ? draft.target : undefined
    if (action === 'create' || action === 'rename') {
      const problem = nameError(name, group.views, target?.id)
      if (problem) return warn(problem)
    }
    const current = draft.action === 'create' && draft.source ? draft.source.view : view
    const change = {
      action, id: target?.id,
      ...((action === 'create' || action === 'rename') && { name: name.trim() }),
      ...((action === 'create' || action === 'replace') && { view: current }),
    }
    const verbs = { create: scope === 'personal' ? '已保存到账号' : '已发布团队视图',
      remove: '已删除视图', replace: '已更新视图', rename: '已重命名视图' }
    // Only a new copy can retry against a newer group without reselecting a target.
    const updated = await commit(scope, action === 'create' ? group.rev : rev, change, verbs[action])
    if (!updated) return
    if (action === 'create' && sameView(view, current)) activate(updated.views[0])
    if (action === 'replace') activate(updated.views.find((row) => row.id === target?.id))
    if (action === 'remove' && baseline?.id === target?.id && baseline?.scope === scope) activate(undefined)
    edit(undefined)
  }

  function groupRows(scope: Scope, close: () => void) {
    if (!data) return
    const { views, defaultId, rev } = data[scope]
    const team = scope === 'team'
    const manage = !team || admin
    const title = label[scope] + '视图'
    return (
      <section className="synced-views" aria-label={title}>
        <div className="menu-label">
          {title}
          {manage && <button className="view-create" disabled={!available}
            onClick={() => { close(); start({ scope, rev, action: 'create' }) }}>
            {team ? <UsersRound size={14} /> : <CloudUpload size={14} />}
            {team ? '发布团队视图' : '保存到账号'}
          </button>}
        </div>
        {!views.length && <small>{team ? '暂无团队视图' : '暂无账号视图'}</small>}
        {views.map((row) => {
          const Icon = row.view.mode === '列表' ? List : Columns3
          const selected = active?.id === row.id && active?.scope === scope
          const preferred = row.id === defaultId
          const star = preferred ? '取消' + label[scope] + '默认' : '设为' + label[scope] + '默认'
          const canUpdate = selected && manage && baseline && !sameView(baseline.view, view) &&
            sameView(row.view, baseline.view)
          return (
            <div key={row.id}>
              <div className={'view-item' + (selected ? ' selected' : '')}>
                <button className="view-apply" title={row.name} aria-label={'应用' + title + ' ' + row.name}
                  aria-pressed={selected} onClick={() => { close(); model.apply(row) }}>
                  <Icon size={15} />
                  <span className="grow">
                    <strong className="truncate">{row.name}</strong>
                    <small>{preferred ? label[scope] + '默认 · ' : ''}{tagTitle(row.view.page, project.tagCatalog)} · {row.view.mode}</small>
                  </span>
                  {selected && <Check size={14} />}
                </button>
                {team && <IconButton name={'复制到个人视图 ' + row.name} icon={Copy}
                  disabled={!available} onClick={() => { close(); copy(row) }} />}
                {manage && <>
                  <IconButton name={star + ' ' + row.name} icon={Star} aria-pressed={preferred}
                    aria-disabled={!available} onClick={() => {
                      if (!available) return
                      const success = preferred && !team && data.team.defaultId ? '已恢复团队默认视图' : '已' + star + '视图'
                      void commit(scope, rev, { action: 'default', id: preferred ? null : row.id }, success)
                    }} />
                  <IconButton name={'重命名' + title + ' ' + row.name} icon={Pencil} disabled={!available}
                    onClick={() => { close(); start({ scope, rev, action: 'rename', target: row }) }} />
                  <IconButton name={'删除' + title + ' ' + row.name} icon={Trash2} disabled={!available}
                    onClick={() => { close(); start({ scope, rev, action: 'remove', target: row }) }} />
                </>}
              </div>
              {canUpdate && <MenuItem disabled={!available} onClick={() => {
                close()
                start({ scope, rev, action: 'replace', target: row })
              }}>
                <Save size={15} />{team ? '修订团队视图' : '更新个人视图'}
              </MenuItem>}
            </div>
          )
        })}
      </section>
    )
  }

  function menu(close: () => void) {
    return <>
      <div className="views-sync">
        <span aria-live="polite">{problem || (loading ? '正在加载视图' : busy ? '正在同步' : '账号与团队')}</span>
        <IconButton name="刷新共享视图" icon={RefreshCw} disabled={loading || busy} onClick={() => void refresh()} />
      </div>
      {groupRows('personal', close)}
      {groupRows('team', close)}
    </>
  }

  function editor() {
    if (!draft) return null
    const { action, scope } = draft
    const team = scope === 'team'
    const deleting = action === 'remove'
    const replacing = action === 'replace'
    const create = action === 'create'
    const verb = deleting ? '删除' : replacing ? (team ? '修订' : '更新') :
      create ? (team ? '发布' : '保存') : '重命名'
    const title = create && !team ? '保存到账号' : verb + label[scope] + '视图'
    const stale = !create && data?.[scope].rev !== draft.rev
    const close = () => { if (!busy) edit(undefined) }
    return createPortal(
      <Modal small title={title} close={close} footer={<>
        <button className="btn" onClick={close} disabled={busy}>取消</button>
        <button type="submit" form="synced-view-editor" disabled={!available || stale || loading}
          className={deleting ? 'btn view-delete' : 'btn primary'}>
          {busy ? '提交中' : verb}
        </button>
      </>}>
        <form id="synced-view-editor" onSubmit={(event) => { event.preventDefault(); void submit() }}>
          {deleting ? <div>确定删除{label[scope]}视图「{name}」吗？{team && '所有项目成员将不再看到此视图。'}缺陷不受影响。</div>
            : replacing ? <div>用当前筛选和布局更新「{name}」？</div>
            : <label className="field">视图名称
              <input autoFocus maxLength={nameLimit} value={name} disabled={busy}
                onChange={(event) => { setName(event.target.value); warn('') }} />
            </label>}
          {(create || replacing) && <>
            <p>{team ? '本项目成员可见名称、搜索词、筛选条件和布局，不共享查询结果。' :
              '仅当前账号可见，跨设备同步。'}</p>
            {summary(create && draft.source ? draft.source.view : view)}
          </>}
          {(problem || stale || error) && <div role="alert">
            {problem || (stale ? '视图已更改，未提交。请取消后重新选择最新视图。' : error)}
          </div>}
        </form>
      </Modal>, document.body)
  }
  return { available, active: data ? active : loading ? baseline : undefined, menu, copy, dialog: editor() }
}
