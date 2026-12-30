import { useEffect, useMemo, useState } from 'react'
import { FolderKanban, RotateCw, Search, ShieldCheck, X } from 'lucide-react'
import { hasAccess, roles } from '../../../../shared/permissions.mjs'
import { useApp } from '../../core/workspace'
import { IconButton } from '../../ui/controls'
import { Level } from './role-picker'
import { request } from './session'
import { useAdminList } from './use-admin-list'
import { matchesUser, UserIdentity, type Account } from './user-identity'
import './project-picker.css'

export function useProjectPicker(active: boolean, busy: boolean) {
  const { directory, project, user, refresh, toast } = useApp()
  const [revision, reload] = useState(0)
  const [query, search] = useState('')
  const [role, filter] = useState('')
  const [selection, select] = useState<number[]>([])
  const [error, report] = useState('')
  const { items, loading, error: loadError } = useAdminList<Account>(active ? 'admin/users' : undefined, revision)
  const people = useMemo(() => {
    if (!active || !items || loadError) return []
    const accounts = new Map(items.map((a) => [a.id, a]))
    return directory.flatMap((member) => {
      const account = accounts.get(member.id)
      if (!account) return []
      const reason = account.disabled ? '已停用' : hasAccess(member, project.id) ? '已加入' : ''
      return [{ member, account, reason }]
    }).sort((a, b) => Number(!!a.reason) - Number(!!b.reason))
  }, [active, directory, items, project.id, loadError])
  const eligible = useMemo(() => new Map(people.filter((p) => !p.reason).map((p) => [p.member.id, p.member])), [people])
  useEffect(() => {
    if (!active || busy || loading || loadError || !items) return
    select((ids) => ids.every((id) => eligible.has(id)) ? ids : ids.filter((id) => eligible.has(id)))
  }, [active, busy, loading, loadError, items, eligible])
  if (!active) return null

  const term = query.trim().toLowerCase()
  const matches = people.filter(({ member, account }) =>
    (!role || role === member.role) && matchesUser(member, account, term))
  const chosen = selection.flatMap((id) => eligible.get(id) ?? [])
  const checked = new Set(chosen.map((m) => m.id))
  const ready = !!chosen.length && !loading && !loadError
  function update(ids: number[]) {
    select(ids)
    report('')
  }
  function retry() {
    void refresh()
    reload((n) => n + 1)
  }
  async function add() {
    if (!ready) return false
    report('')
    try {
      await request('admin/project-members', { actor: user.id, project: project.id, ids: [...checked] })
    } catch (e) {
      report((e as Error).message)
      if ((e as { code?: string }).code === 'PROJECT_MEMBERS_CHANGED') retry()
      return false
    }
    void refresh()
    toast('已将 ' + chosen.length + ' 名成员添加到「' + project.name + '」')
    return true
  }
  const content = <div className="project-picker">
    <div className="picker-destination">
      <FolderKanban size={17} /><strong className="truncate grow" title={project.name}>{project.name}</strong>
      <span><ShieldCheck size={14} />沿用工作区角色</span>
    </div>
    <div className="permission-tools picker-filters">
      <label className="permission-search grow"><Search size={16} />
        <input type="search" aria-label="搜索用户" placeholder="姓名、账号或编号"
          value={query} onChange={(e) => search(e.target.value)} />
      </label>
      <select aria-label="筛选用户角色" value={role} onChange={(e) => filter(e.target.value)}>
        <option value="">全部角色</option>
        {roles.map((r) => <option key={r}>{r}</option>)}
      </select>
      <IconButton name="刷新用户列表" icon={RotateCw} disabled={loading || busy} onClick={retry} />
    </div>
    <div className="picker-people" role="group" aria-label="用户管理" aria-busy={loading} key={term + ':' + role}
      style={{ maxHeight: Math.max(2, directory.length) * 64 + 2 }}>
      {loadError ? <div className="picker-empty" role="alert">用户列表{loadError}
        <button className="link" onClick={retry}>重新加载</button>
      </div> : !matches.length ? <div className="picker-empty" role="status">
        {loading ? '正在加载用户…' : term || role ? '没有匹配的用户' : '暂无可见用户'}
        {(term || role) && <button className="link" onClick={() => { search(''); filter('') }}>清空筛选</button>}
      </div> : matches.map(({ member, account, reason }) => (
        <label key={member.id} className="picker-person" data-unavailable={!!reason}>
          <input type="checkbox" aria-label={member.name + (reason ? '，' + reason : '')}
            checked={checked.has(member.id)} disabled={!!reason || busy || loading}
            onChange={(e) => update(e.target.checked ? [...selection, member.id] : selection.filter((id) => id !== member.id))} />
          <UserIdentity member={member} account={account} picker size={34} />
          <span className="user-role">{member.role}{reason ? <small>{reason}</small> : <Level role={member.role} />}</span>
        </label>
      ))}
    </div>
    <div className="picker-summary">
      <span aria-live="polite">已选 <b>{chosen.length}</b> 人</span>
      <div className="grow">
        {chosen.map((m) => <button key={m.id} disabled={busy} aria-label={'移除 ' + m.name}
          title={m.name} onClick={() => update(selection.filter((id) => id !== m.id))}>
          <span className="truncate">{m.name}</span><X size={13} />
        </button>)}
      </div>
      {!!chosen.length && <button className="link" disabled={busy} onClick={() => update([])}>清空</button>}
      {loading && !!items && <small role="status">正在刷新…</small>}
      {!loading && !loadError && !chosen.length && <small>{eligible.size ? '可添加 ' + eligible.size + ' 人' : '暂无可添加的用户'}</small>}
    </div>
    {error && <div className="warning" role="alert">{error}</div>}
  </div>
  return { content, count: checked.size, ready, add }
}
