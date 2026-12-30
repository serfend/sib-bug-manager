import { useId, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronDown, Plus } from 'lucide-react'
import { productModelError, productModelsFor, productModelText } from '../../../../shared/product-model.mjs'
import { canManageProductModels } from '../../../../shared/permissions.mjs'
import { useSubmission } from '../../core/draft-guard'
import { useApp } from '../../core/workspace'
import { MenuItem, Modal, Popup } from '../../ui/controls'

const modelOrder = new Intl.Collator('zh-CN', { numeric: true })

export function modelLabel(value: string) {
  if (!value) return '未填写'
  return ['未填写', '全部产品型号', '清空产品型号'].includes(value) ? '「' + value + '」' : value
}

export function ModelCriterion({ value }: { value: string }) {
  const text = '产品型号：' + modelLabel(value)
  return <span className="model-text truncate" title={text}>{text}</span>
}

export function ModelCaption({ value }: { value?: string }) {
  const model = productModelText(value)
  if (!model) return null
  return <small className="model-caption truncate" title={model}>型号：{model}</small>
}

export function ModelOptions({ models, value, choose, filter }: {
  models: string[]
  value?: string
  choose: (next?: string) => void
  filter: boolean
}) {
  const [query, search] = useState('')
  const term = query.trim().toLowerCase()
  const matches = term ? models.filter((model) => model.toLowerCase().includes(term)) : models
  return (
    <div className="model-options">
      {(models.length > 8 || query) && <input className="project-search" type="search" aria-label="搜索产品型号"
        placeholder="搜索产品型号" value={query} onChange={(e) => search(e.target.value)} />}
      {!term && filter && (
        <MenuItem selected={value === undefined} onClick={() => choose()}>全部产品型号</MenuItem>
      )}
      {!term && (filter || value) && (
        <MenuItem selected={value === ''} onClick={() => choose('')}>
          {filter ? '未填写' : '清空产品型号'}
        </MenuItem>
      )}
      {matches.map((model) => (
        <MenuItem key={model} selected={value === model} onClick={() => choose(model)}>
          {modelLabel(model)}
        </MenuItem>
      ))}
      {term && !matches.length && <div className="menu-label" role="status">没有匹配的型号</div>}
    </div>
  )
}

// undefined removes the filter; '' deliberately selects issues without a model.
export function ProductModelMenu({
  value,
  onChange,
  filter = false,
}: {
  value?: string
  onChange: (next?: string) => void
  filter?: boolean
}) {
  const { issues, project } = useApp()
  const models = useMemo(() => {
    // Unused catalog entries are choices for drafts, not empty filters.
    if (!filter) return productModelsFor(project)
    const values = new Set<string>()
    for (const issue of issues) {
      if (issue.project !== project.id || !issue.productModel || productModelError(issue.productModel)) continue
      const model = productModelText(issue.productModel)
      if (model) values.add(model)
    }
    return [...values].sort(modelOrder.compare)
  }, [filter, issues, project.id, project.productModels])
  const text = !filter && !value ? (models.length ? '请选择型号' : '暂无可选型号')
    : value === undefined ? '全部产品型号' : modelLabel(value)
  return (
    <Popup
      name={filter ? '产品型号' : '选择已有产品型号'}
      tip={text}
      disabled={!filter && !models.length && !value}
      wide={260}
      align="right"
      className={filter ? 'btn filter' + (value === undefined ? '' : ' chosen') : 'select'}
      trigger={
        <>
          <span className={'model-text truncate' + (!filter && !value ? ' dim' : '')}>{text}</span>
          <ChevronDown size={14} />
        </>
      }
    >
      {(close) => <ModelOptions models={models} value={value} filter={filter}
        choose={(next) => { onChange(next); close() }} />}
    </Popup>
  )
}

function AddModel({ close, select }: { close: () => void; select: (model: string) => void }) {
  const { project, change } = useApp()
  const form = useId()
  const [name, setName] = useState('')
  const [busy, run] = useSubmission()
  const model = productModelText(name)
  const error = productModelError(name)
  const models = productModelsFor(project)
  const exists = models.includes(model) ? model : models.find((item) => item.toLowerCase() === model.toLowerCase())
  const disabled = busy || !model || !!error
  const dismiss = () => { if (!busy) close() }
  return createPortal(
    <Modal small title="新增产品型号" close={dismiss} footer={<>
      <button type="button" className="btn" disabled={busy} onClick={dismiss}>取消</button>
      <button type="submit" form={form} className="btn primary" disabled={disabled} aria-busy={busy}>
        {exists ? '选用已有型号' : '新增并选用'}
      </button>
    </>}>
      <form id={form} onSubmit={(e) => {
        e.preventDefault()
        if (disabled) return
        void run(async () => {
          if (!exists && await change({ kind: 'addProductModel', name: model }, '已新增产品型号') === undefined) return
          select(exists ?? model)
          close()
        })
      }}>
        <div className="model-project">所属项目：{project.name}</div>
        <label className="field">
          型号名称
          <input autoFocus value={name} autoComplete="off" spellCheck={false} disabled={busy}
            aria-invalid={!!error} aria-describedby={error || exists ? form + '-note' : undefined}
            onChange={(e) => setName(e.target.value)} />
        </label>
        {error && <small id={form + '-note'} role="alert" className="model-error">{error}</small>}
        {exists && <small id={form + '-note'} role="status">该型号已在当前项目目录中</small>}
      </form>
    </Modal>,
    document.body,
  )
}

export function ProductModelInput({
  value, error, onChange,
}: {
  value: string
  error: string
  onChange: (next: string) => void
}) {
  const { user, project } = useApp()
  const [adding, setAdding] = useState(false)
  const model = productModelText(value)
  const retired = model && !productModelsFor(project).includes(model)
  return (
    <div className="field model-field">
      <div className="model-heading">
        产品型号
        {canManageProductModels(user) && <button type="button" className="link" aria-label="新增产品型号"
          onClick={() => setAdding(true)}><Plus size={14} />新增型号</button>}
      </div>
      <ProductModelMenu value={model} onChange={(next) => onChange(next ?? '')} />
      {error && <small role="alert" className="model-error">{error}</small>}
      {!error && retired && <small role="status" className="dim">此型号已移出项目目录</small>}
      {adding && canManageProductModels(user) &&
        <AddModel key={project.id} close={() => setAdding(false)} select={onChange} />}
    </div>
  )
}
