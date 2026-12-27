import { useId, useMemo } from 'react'
import { ChevronDown } from 'lucide-react'
import { productModelError, productModelText } from '../../../../shared/product-model.mjs'
import { useApp } from '../../core/workspace'
import { MenuItem, Popup } from '../../ui/controls'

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
    const values = new Set<string>()
    for (const issue of issues) {
      if (issue.project !== project.id || !issue.productModel || productModelError(issue.productModel)) continue
      const model = productModelText(issue.productModel)
      if (model) values.add(model)
    }
    return [...values].sort(modelOrder.compare)
  }, [issues, project.id])
  const text = value === undefined ? '全部产品型号' : modelLabel(value)
  return (
    <Popup
      name={filter ? '产品型号' : '选择已有产品型号'}
      tip={filter ? text : '选择已有产品型号'}
      disabled={!filter && !models.length && !value}
      wide={260}
      align="right"
      className={filter ? 'btn filter' + (value === undefined ? '' : ' chosen') : 'icon-btn'}
      trigger={
        <>
          {filter && <span className="model-text truncate">{text}</span>}
          <ChevronDown size={14} />
        </>
      }
    >
      {(close) => {
        function choose(next?: string) {
          onChange(next)
          close()
        }
        return (
          <div className="model-options">
            {filter && (
              <MenuItem selected={value === undefined} onClick={() => choose()}>全部产品型号</MenuItem>
            )}
            {(filter || value) && (
              <MenuItem selected={value === ''} onClick={() => choose('')}>
                {filter ? '未填写' : '清空产品型号'}
              </MenuItem>
            )}
            {models.map((model) => (
              <MenuItem key={model} selected={value === model} onClick={() => choose(model)}>
                {modelLabel(model)}
              </MenuItem>
            ))}
          </div>
        )
      }}
    </Popup>
  )
}

export function ProductModelInput({
  value, error, onChange,
}: {
  value: string
  error: string
  onChange: (next: string) => void
}) {
  const id = useId()
  return (
    <div className="field model-field">
      <label htmlFor={id}>产品型号</label>
      <div className="model-input">
        <input
          id={id}
          value={value}
          autoComplete="off"
          spellCheck={false}
          placeholder="选填"
          aria-invalid={!!error}
          aria-describedby={error ? id + '-error' : undefined}
          onChange={(event) => onChange(event.target.value)}
        />
        <ProductModelMenu value={value.trim()} onChange={(next) => onChange(next ?? '')} />
      </div>
      {error && <small id={id + '-error'} role="alert" className="model-error">{error}</small>}
    </div>
  )
}
