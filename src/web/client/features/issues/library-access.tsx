import { useState } from 'react'
import { BookOpen, ShieldCheck } from 'lucide-react'
import { canCollaborate, hasAccess, isAdmin, libraryAccess } from '../../../../shared/permissions.mjs'
import type { LibraryAccess } from '../../../../shared/workspace-types'
import { canDiscard, usePageGuard, useSubmission } from '../../core/draft-guard'
import { useApp, type Project } from '../../core/workspace'
import { Modal } from '../../ui/controls'
import type { LibraryScope } from './library-scope'
import './library-access.css'

export const libraryLevels = { inherit: '继承项目', none: '无库权限', read: '仅可读', maintain: '可维护' }
type Level = LibraryAccess | 'inherit'

export function LibraryAccessDialog({ close, project, memberId }: {
  close: () => void; project: Project; memberId?: number
}) {
  const { directory, change } = useApp()
  const candidates = directory.filter((m) => !isAdmin(m))
  const [id, select] = useState(memberId ?? candidates[0]?.id)
  const member = candidates.find((m) => m.id === id)
  const current: Level = project.libraryPolicy?.grants[id] ?? 'inherit'
  const revision = project.libraryPolicy?.rev ?? 0
  const [draft, setDraft] = useState<{ access: Level; rev: number }>()
  const [busy, submit] = useSubmission()
  const status = { busy, modified: !!draft }
  usePageGuard(status)
  const stale = draft && revision !== draft.rev
  const dismiss = () => { if (canDiscard(status)) close() }
  const blocked = !member || !draft || stale || busy || (draft.access === 'maintain' && !canCollaborate(member))
  return <Modal title="库权限" close={dismiss} footer={<>
    <button className="btn" disabled={busy} onClick={dismiss}>取消</button>
    <button className="btn primary" disabled={blocked} onClick={() => {
      if (!draft || blocked) return
      submit(async () => {
        const result = await change({ kind: 'testLibrary', action: 'access', project: project.id, member: id, ...draft },
          '库权限已更新')
        if (result !== undefined) close()
      })
    }}>保存库权限</button>
  </>}>
    <div className="library-grants">
      <strong>库 #{project.id} · {project.name}</strong>
      {member ? <>
        {memberId !== undefined ? <div>授权成员：{member.name} · {member.role}</div> :
        <label className="field">授权成员
          <select aria-label="授权成员" value={id} disabled={busy} onChange={(event) => {
            if (!canDiscard(status)) return
            setDraft(undefined)
            select(+event.target.value)
          }}>
            {candidates.map((m) => <option value={m.id} key={m.id}>{m.name} · {m.role}</option>)}
          </select>
        </label>}
        <div>项目：{hasAccess(member, project.id) ? '可访问' : '不可访问'} · 当前库权限：{libraryLevels[libraryAccess(member, project)]}</div>
        <label className="field">访问级别
          <select aria-label="访问级别" disabled={busy || stale} value={draft?.access ?? current} onChange={(event) => {
            const access = event.target.value as Level
            setDraft(access === current ? undefined : { access, rev: revision })
          }}>
            {Object.entries(libraryLevels).map(([key, label]) =>
              <option value={key} disabled={key === 'maintain' && !canCollaborate(member)} key={key}>{label}</option>)}
          </select>
        </label>
        <small>独立授权不改变项目权限。规划和升级需要本库维护权及项目协作权；已规划的版本仍归项目。</small>
        {stale && <div className="warning" role="alert">库权限已变更。
          <button className="link" type="button" onClick={() => setDraft(undefined)}>载入最新设置</button>
        </div>}
      </> : <div>暂无可授权的非管理员成员</div>}
    </div>
  </Modal>
}

export function LibrarySwitcher({ scopes, selected, choose }: {
  scopes: LibraryScope[]; selected: LibraryScope; choose: (id: number) => void
}) {
  const { user, project } = useApp()
  const [open, setOpen] = useState(false)
  return <div className="library-switcher">
    <BookOpen size={16} aria-hidden />
    {scopes.length > 1 ? <select aria-label="切换用例库" value={selected.id} onChange={(e) => choose(+e.target.value)}>
      {scopes.map((scope) => <option key={scope.id} value={scope.id}>{scope.name}</option>)}
    </select> : <strong className="truncate" title={selected.name}>{selected.name}</strong>}
    <span>{libraryLevels[selected.access]}</span>
    {isAdmin(user) && <>
      <button className="btn" onClick={() => setOpen(true)}><ShieldCheck size={16} />库权限</button>
      {open && <LibraryAccessDialog project={project} close={() => setOpen(false)} />}
    </>}
  </div>
}
