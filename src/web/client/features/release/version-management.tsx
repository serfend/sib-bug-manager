import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Archive, ArchiveRestore, FolderKanban, GitBranch, LockKeyhole, Pencil, Plus, SearchX, Star,
} from 'lucide-react'
import { canChange } from '../../../../shared/permissions.mjs'
import {
  versionError, versionLimit, versionNameLimit, versionOrder, versionsFor,
} from '../../../../shared/project-versions.mjs'
import { useApp } from '../../core/workspace'
import { usePageGuard, useSubmission } from '../../core/draft-guard'
import { IconButton, Modal, SelectionGroup } from '../../ui/controls'
import { SearchForm, SearchInput } from '../../ui/search-form'
import '../issues/catalog-tools.css'
import './version-management.css'

type Task = { action: 'save'; id?: number } | { action: 'archive' | 'restore' | 'default'; id: number }
type Counts = { issues: number; plans: number }

function VersionAction({ task, counts, close }: {
  task: Task; counts: Counts; close: (saved?: boolean) => void
}) {
  const { project, change } = useApp()
  const catalog = versionsFor(project.versionCatalog)
  const [base] = useState(catalog)
  const { id, action } = task
  const previous = id === undefined ? '' : base.items[id].name
  const [name, edit] = useState(previous)
  const [busy, run] = useSubmission()
  const form = useId()
  usePageGuard({ busy, modified: name !== previous })
  const title = action === 'save' ? previous ? '重命名版本' : '新建版本' :
    action === 'archive' ? '归档版本' : action === 'restore' ? '恢复版本' : '设为默认版本'
  const stale = base.rev !== catalog.rev
  const error = stale && !busy ? '版本列表已更新，请返回列表后重试' :
    action === 'save' ? versionError(name, base.items, id) : ''
  const disabled = busy || !!error || (action === 'save' && name.trim() === previous)
  const cancel = () => { if (!busy) close() }
  const replacement = action === 'archive' && id === base.defaultId
    ? versionOrder(base).find((index) => index !== id && !base.items[index].archived) : undefined
  const feedback = {
    save: previous ? '版本已重命名' : '已新建版本', archive: '版本已归档', restore: '版本已恢复', default: '默认版本已更新',
  }
  return <Modal small title={title} close={cancel} footer={<>
    <button className="btn" disabled={busy} onClick={cancel}>取消</button>
    <button className="btn primary" type="submit" form={form} disabled={disabled} aria-busy={busy}>
      {{ save: '保存', archive: '确认归档', restore: '确认恢复', default: '确认设置' }[action]}
    </button>
  </>}>
    <form className="version-action" id={form} onSubmit={(e) => {
      e.preventDefault()
      if (disabled) return
      void run(async () => {
        const input = { kind: 'version' as const, rev: base.rev }
        const result = await change(task.action === 'save' ? { ...input, ...task, name } : { ...input, ...task },
          feedback[action])
        if (result !== undefined) close(true)
      })
    }}>
      {action === 'save' ? <>
        <label className="field">版本名称
          <small aria-hidden>{name.length} / {versionNameLimit}</small>
          <input aria-label="版本名称" autoFocus autoComplete="off" spellCheck={false} placeholder="例如 v2.6.0"
            maxLength={versionNameLimit} value={name} disabled={busy} onChange={(e) => edit(e.target.value)} />
        </label>
        {previous && <p>关联的 {counts.issues} 条缺陷和 {counts.plans} 个测试计划将同步显示新名称。</p>}
      </> : <>
        <strong><GitBranch size={17} />{previous}</strong>
        {action === 'archive' && <>
          <p>归档后，新建缺陷和测试计划将无法选择该版本。已关联的 {counts.issues} 条缺陷和 {counts.plans} 个测试计划会保留。</p>
          {replacement !== undefined && <p>默认版本将改为「{base.items[replacement].name}」。</p>}
        </>}
        {action === 'restore' && <p>恢复后，新建缺陷和测试计划时可再次选择该版本。</p>}
        {action === 'default' && <p>新建缺陷时将默认选中该版本，已有缺陷和草稿不受影响。</p>}
      </>}
      {error && (name || stale) && <div role="alert">{error}</div>}
    </form>
  </Modal>
}

export function VersionManagement({ close }: { close: () => void }) {
  const { project, user, issues, go } = useApp()
  const writable = canChange(user, 'version')
  const catalog = versionsFor(project.versionCatalog)
  const [archived, select] = useState(false)
  const [query, search] = useState('')
  const [task, edit] = useState<Task>()
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = 0
  }, [query, archived])
  const counts = useMemo(() => {
    const totals = catalog.items.map(() => ({ issues: 0, plans: 0 }))
    for (const issue of issues) if (totals[issue.version]) totals[issue.version].issues++
    for (const plan of project.testPlans ?? []) {
      const id = plan.details?.targetVersion
      if (id != null && totals[id]) totals[id].plans++
    }
    return totals
  }, [issues, project.testPlans, catalog])
  const order = versionOrder(catalog)
  const active = order.filter((id) => !catalog.items[id].archived).length
  const term = query.trim().toLowerCase()
  const rows = order.filter((id) => {
    const item = catalog.items[id]
    return !!item.archived === archived && item.name.toLowerCase().includes(term)
  })
  const full = order.length >= versionLimit
  return <>
    <div hidden={!!task}>
      <Modal title="版本管理" close={close}>
        <section className="version-catalog">
          <div className="vc-project">
            <FolderKanban size={16} /><span className="truncate" title={project.name}>{project.name}</span>
            {!writable && <><span className="grow" /><LockKeyhole size={14} />只读</>}
          </div>
          <SearchForm className="catalog-tools" label="版本筛选" onReset={() => { select(false); search('') }} extra={<>
              {writable && <button className="btn primary" disabled={full} title={full ? '版本数量已达上限' : undefined}
                onClick={() => edit({ action: 'save' })}><Plus size={16} />新建版本</button>}
            </>}>
            <SelectionGroup className="catalog-scopes" aria-label="版本状态">
              <button aria-pressed={!archived} onClick={() => select(false)}>使用中 <small>{active}</small></button>
              <button aria-pressed={archived} onClick={() => select(true)}>已归档 <small>{order.length - active}</small></button>
            </SelectionGroup>
            <SearchInput className="catalog-search" ref={input} aria-label="搜索版本"
              placeholder="搜索版本" value={query} onChange={search} />
          </SearchForm>
          <div className="vc-list" ref={list} data-readonly={!writable}>
            <div className="vc-row vc-labels">
              <span>版本名称</span><span>关联缺陷</span><span>测试计划</span>{writable && <span>操作</span>}
            </div>
            {rows.map((id) => {
              const { name } = catalog.items[id]
              const isDefault = catalog.defaultId === id
              const count = counts[id].issues
              return <div className="vc-row" key={id}>
                <strong><i>{archived ? <Archive size={16} /> : <GitBranch size={16} />}</i>
                  <span>{name}</span>{isDefault && <small>默认</small>}
                </strong>
                <span><small>关联缺陷 </small>{count ? <button className="link" aria-label={'查看关联缺陷 ' + name}
                  onClick={() => { close(); go('缺陷管理', { version: id }) }}>{count}</button> : 0}</span>
                <span><small>测试计划 </small>{counts[id].plans}</span>
                {writable && <div className="vc-actions">
                  {archived ? <button className="link" aria-label={'恢复 ' + name}
                    onClick={() => edit({ action: 'restore', id })}><ArchiveRestore size={15} />恢复</button> : <>
                    <IconButton name={'设为默认版本 ' + name} title={isDefault ? '当前默认版本' : '设为默认版本'}
                      icon={Star} disabled={isDefault} onClick={() => edit({ action: 'default', id })} />
                    <IconButton name={'重命名 ' + name} title="重命名" icon={Pencil} onClick={() => edit({ action: 'save', id })} />
                    <IconButton name={'归档 ' + name} title={active === 1 ? '至少保留一个使用中的版本' : '归档'}
                      disabled={active === 1} icon={Archive} onClick={() => edit({ action: 'archive', id })} />
                  </>}
                </div>}
              </div>
            })}
            {!rows.length && <div className="empty" role="status">
              {term ? <><SearchX />没有匹配的版本<button className="link" onClick={() => search('')}>清空搜索</button></>
                : <><Archive />暂无已归档版本</>}
            </div>}
          </div>
        </section>
      </Modal>
    </div>
    {task && <VersionAction task={task} counts={task.id === undefined ? { issues: 0, plans: 0 } : counts[task.id]}
      close={(saved) => {
        if (saved) {
          if (task.action === 'save' || task.action === 'restore') {
            search('')
            select(false)
          }
          if (task.id === undefined && list.current) list.current.scrollTop = 0
          // Archived, restored or newly disabled actions can no longer take focus.
          if (task.action !== 'save') requestAnimationFrame(() => input.current?.focus())
        }
        edit(undefined)
      }} />}
  </>
}
