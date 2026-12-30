import { useId, useMemo, useState, type FormEvent } from 'react'
import { Box, Check, ChevronDown, FolderKanban, LockKeyhole, Pencil, Plus, Search, Settings2, Trash2 } from 'lucide-react'
import { canManageProductModels } from '../../../../shared/permissions.mjs'
import {
  builtInModels, hasModelName, productModelError, productModelLimit, productModelsFor, productModelText,
} from '../../../../shared/product-model.mjs'
import { canDiscard, usePageGuard, useSubmission, type DraftStatus } from '../../core/draft-guard'
import { pages } from '../../core/navigation'
import { useApp } from '../../core/workspace'
import { IconButton, Modal, Popup, SelectionGroup } from '../../ui/controls'
import { ModelOptions, modelLabel } from './product-model'
import './product-model-management.css'

export const modelManagement = '产品型号管理'

export function PlanModelField({ models, value, unavailable, disabled, manage, onChange }: {
  models: string[]; value?: string; unavailable: boolean; disabled: boolean
  manage: () => void; onChange: (model?: string) => void
}) {
  const { user } = useApp()
  const custom = models.slice(builtInModels.length)
  const selected = value && !builtInModels.includes(value) ? value : undefined
  return <div className="field plan-model">
    <div className="plan-model-label">
      产品型号
      <span className="grow" />
      {canManageProductModels(user) && <button type="button" className="link" disabled={disabled} onClick={manage}>
        <Settings2 size={14} />{modelManagement}
      </button>}
    </div>
    <SelectionGroup className="plan-model-options" aria-label="产品型号">
      {builtInModels.map((model) => <button key={model} type="button" disabled={disabled}
        aria-pressed={value === model} onClick={() => onChange(value === model ? undefined : model)}>
        {value === model && <Check size={15} />}{model}
      </button>)}
      {(custom.length > 0 || selected) && <Popup name="选择自定义型号" tip={selected || '自定义型号'}
        disabled={disabled} wide={260} align="right" className={selected ? 'chosen' : ''}
        trigger={<><span className="truncate">{selected ? modelLabel(selected) : '自定义型号'}</span><ChevronDown size={14} /></>}>
        {(close) => <ModelOptions models={custom} value={selected} filter={false}
          choose={(next) => { onChange(next || undefined); close() }} />}
      </Popup>}
    </SelectionGroup>
    {unavailable && <small role="alert" className="model-error">此型号已不在项目目录中，请重选或清空。</small>}
  </div>
}

type Counts = { issues: number; plans: number }
type Task = { action: 'add' } | { action: 'rename' | 'remove'; previous: string; counts: Counts }
type ManagerProps = { close?: () => void; select?: (name: string) => void; background?: DraftStatus; current?: string }

function ModelAction({ task, close, background, select }: ManagerProps & {
  task: Task; close: () => void
}) {
  const { change, project } = useApp()
  const form = useId()
  const [busy, run] = useSubmission()
  const previous = task.action === 'add' ? '' : task.previous
  const [draft, set] = useState(previous)
  const model = productModelText(draft)
  const removing = task.action === 'remove'
  const models = productModelsFor(project)
  const modified = !removing && draft !== previous
  const stale = previous && !models.includes(previous)
  const error = stale ? '该型号已被修改或移除，请返回目录。' : removing ? '' :
    productModelError(draft) || (hasModelName(models, model, previous) ? '此产品型号已存在' : '')
  const disabled = busy || !!error || (!removing && (!model || model === previous))
  const title = task.action === 'add' ? '新增产品型号' : removing ? '移除产品型号' : '重命名产品型号'
  usePageGuard({ ...background, busy: busy || !!background?.busy, modified: modified || background?.modified })
  function dismiss() {
    if (canDiscard({ busy, modified })) close()
  }
  function submit(event: FormEvent) {
    event.preventDefault()
    if (disabled) return
    void run(async () => {
      const result = task.action === 'add'
        ? await change({ kind: 'addProductModel', name: model }, '已新增产品型号')
        : removing
          ? await change({ kind: 'manageProductModel', action: 'remove', previous }, '已移除产品型号')
          : await change({ kind: 'manageProductModel', action: 'rename', previous, name: model }, '已重命名产品型号')
      if (result === undefined) return
      if (select && !removing) select(model)
      else close()
    })
  }
  return <Modal small title={title} close={dismiss} footer={<>
    <button className="btn" disabled={busy} onClick={dismiss}>取消</button>
    <button className={'btn primary' + (removing ? ' model-remove' : '')} form={form} disabled={disabled} aria-busy={busy}>
      {removing ? '确认移除' : select ? task.action === 'add' ? '新增并选用' : '保存并选用' : '保存'}
    </button>
  </>}>
    <form id={form} onSubmit={submit} className="model-action">
      <div className="catalog-project"><FolderKanban size={15} />{project.name}</div>
      {removing ? <strong>从项目目录中移除「{previous}」？</strong> :
        <div className="field">
          <label htmlFor={form + '-name'}>型号名称 <em aria-hidden="true">*</em></label>
          <small>{draft.length} / {productModelLimit}</small>
          <input autoFocus required id={form + '-name'} value={draft} placeholder="输入型号名称" readOnly={busy}
            aria-invalid={!!error} autoComplete="off" spellCheck={false} onChange={(e) => set(e.target.value)} />
        </div>}
      {error && <small className="model-error" role="alert">{error}</small>}
      {task.action !== 'add' && <p>已有 {task.counts.issues} 个缺陷、{task.counts.plans} 个归档版本使用此型号。
        {removing ? '移除' : '重命名'}后，历史记录仍保留原型号。</p>}
    </form>
  </Modal>
}

const scopes = ['全部', '系统内置', '自定义']

export function ProductModelManagement({ close, select, background, current }: ManagerProps) {
  const { user, project, issues, go } = useApp()
  const [query, search] = useState('')
  const [scope, filter] = useState(0)
  const [task, edit] = useState<Task>()
  const catalog = useMemo(() => {
    const counts = new Map<string, Counts>(productModelsFor(project).map((model) => [model, { issues: 0, plans: 0 }]))
    for (const issue of issues) {
      const linked = counts.get(productModelText(issue.productModel))
      if (linked) linked.issues++
      for (const event of issue.history) {
        const model = event.archivedPlan?.productModel
        const archived = model && counts.get(model)
        if (archived) archived.plans++
      }
    }
    return [...counts].map(([name, counts]) => ({ name, counts, builtIn: builtInModels.includes(name) }))
  }, [issues, project])
  usePageGuard(task ? undefined : background)
  if (!canManageProductModels(user)) return <div role="alert" className="empty">当前账号无权管理产品型号</div>
  const term = query.trim().toLowerCase()
  const rows = catalog.filter(({ name, builtIn }) => (!scope || scope === (builtIn ? 1 : 2)) &&
    name.toLowerCase().includes(term))
  const totals = [catalog.length, builtInModels.length, catalog.length - builtInModels.length]
  const action = task && <ModelAction task={task} background={background} select={select} close={() => edit(undefined)} />
  const add = <button className="btn primary" onClick={() => { search(''); filter(0); edit({ action: 'add' }) }}>
    <Plus size={16} />新增型号
  </button>
  const list = <section className="model-catalog" aria-label="型号目录">
    {!close && <div className="heading"><h1>{modelManagement}</h1><span className="grow" />{add}</div>}
    {close && <div className="catalog-project"><FolderKanban size={15} />{project.name}</div>}
    <div className="catalog-tools">
      {!close && <SelectionGroup className="catalog-scopes" aria-label="型号来源">
        {scopes.map((label, index) => <button key={label} aria-pressed={index === scope}
          onClick={() => filter(index)}>{label}<small>{totals[index]}</small></button>)}
      </SelectionGroup>}
      <label><Search size={16} /><input type="search" aria-label="搜索产品型号" value={query}
        placeholder="搜索产品型号" onChange={(e) => search(e.target.value)} /></label>
      {close && add}
    </div>
    <div className="catalog-list">
      <div className="catalog-row catalog-head">
        <span>型号名称</span><span>来源</span><span>关联缺陷</span><span>归档版本</span><span>操作</span>
      </div>
      {rows.map(({ name, counts, builtIn }) => (
        <div className="catalog-row" key={name} data-origin={builtIn ? 'system' : 'project'}>
          <strong><i><Box size={17} /></i><span>{modelLabel(name)}</span></strong>
          <span><span className="catalog-source">{builtIn ? '系统内置' : '自定义'}</span></span>
          <span><small>关联缺陷 </small>{counts.issues && !close
            ? <button className="link catalog-count" title={'查看 ' + name + ' 的缺陷'}
              aria-label={'查看 ' + name + ' 的 ' + counts.issues + ' 个缺陷'} onClick={() => go(pages[1], { productModel: name })}>
              {counts.issues}
            </button> : counts.issues}</span>
          <span><small>归档版本 </small>{counts.plans}</span>
          <div className="catalog-actions">
            {builtIn ? !close && <span title="内置型号不可修改或移除"><LockKeyhole size={14} />已锁定</span> : <>
              <IconButton name={'重命名 ' + name} icon={Pencil} onClick={() => edit({ action: 'rename', previous: name, counts })} />
              <IconButton name={'移除 ' + name} icon={Trash2} onClick={() => edit({ action: 'remove', previous: name, counts })} />
            </>}
            {select && <button className="link" aria-label={'选用 ' + name} aria-pressed={current === name}
              onClick={() => select(name)}>{current === name ? <><Check size={14} />已选</> : '选用'}</button>}
          </div>
        </div>
      ))}
      {!rows.length && <div className="empty" role="status"><Search />{term ? '没有匹配的型号' : '暂无自定义型号'}
        {term && <button className="link" onClick={() => search('')}>清空搜索</button>}</div>}
    </div>
  </section>
  if (!close) return <>{list}{action}</>
  return action || <Modal title={modelManagement} close={close}
    footer={<button className="btn" onClick={close}>返回方案</button>}>{list}</Modal>
}
