import { useMemo, useState } from 'react'
import {
  BatteryCharging, Box, ChevronDown, CircuitBoard, Cpu, Layers, Monitor, Radio, Server, Settings2, Smartphone,
  Tablet, Wrench, Zap, type LucideIcon,
} from 'lucide-react'
import { canSelectModel, modelProfile, productModelError, productModelsFor, productModelText } from '../../../../shared/product-model.mjs'
import type { ProductModelProfile, Project } from '../../../../shared/workspace-types'
import { useApp } from '../../core/workspace'
import { MenuItem, Popup } from '../../ui/controls'

const modelOrder = new Intl.Collator('zh-CN', { numeric: true })

export const modelGlyphs: Record<Extract<ProductModelProfile['icon'], string>, [LucideIcon, string]> = {
  box: [Box, '产品'], cpu: [Cpu, '芯片'], circuit: [CircuitBoard, '电路板'], monitor: [Monitor, '显示器'],
  phone: [Smartphone, '手机'], tablet: [Tablet, '平板'], server: [Server, '服务器'], radio: [Radio, '无线'],
  battery: [BatteryCharging, '电池'], zap: [Zap, '电源'], layers: [Layers, '组件'], wrench: [Wrench, '工具'],
}

const characters = new Intl.Segmenter('zh-CN', { granularity: 'grapheme' })

export function ModelGlyph({ icon, name, size = 16 }: {
  icon: ProductModelProfile['icon']; name: string; size?: number
}) {
  if (!icon) {
    const initials = Array.from(characters.segment(name.trim()), (part) => part.segment).slice(0, 3).join('')
    return <span className="model-initials" aria-hidden="true" data-initials={initials || '...'} />
  }
  if (typeof icon === 'object') return <img className="model-image" src={'data:image/png;base64,' + icon.png} alt="" />
  const [Icon] = modelGlyphs[icon]
  return <Icon size={size} aria-hidden="true" />
}

export function visibleModels(project: Project) {
  return productModelsFor(project).filter((name) => !modelProfile(project, name).hidden)
}

export function matchesModel(name: string, profile: ProductModelProfile, term: string) {
  return !term || [name, profile.alias, ...profile.tags, profile.description].some((text) => text.toLowerCase().includes(term))
}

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
  const { project } = useApp()
  const [query, search] = useState('')
  const term = query.trim().toLowerCase()
  const matches = models.filter((name) => matchesModel(name, modelProfile(project, name), term))
  return (
    <div className="model-options">
      {(models.length > 8 || project.productModelProfiles || query) && <input className="project-search" type="search" aria-label="搜索产品型号"
        placeholder="搜索型号、别名或标签" value={query} onChange={(e) => search(e.target.value)} />}
      {!term && filter && (
        <MenuItem selected={value === undefined} onClick={() => choose()}>全部产品型号</MenuItem>
      )}
      {!term && (filter || value) && (
        <MenuItem selected={value === ''} onClick={() => choose('')}>
          {filter ? '未填写' : '清空产品型号'}
        </MenuItem>
      )}
      {matches.map((model) => {
        const { alias, enabled, description, icon } = modelProfile(project, model)
        return <MenuItem key={model} selected={value === model} disabled={!filter && !enabled} onClick={() => choose(model)}>
          <ModelGlyph icon={icon} name={model} />
          <span className="model-option-name" title={description}>{modelLabel(model)}{alias && <small>{alias}</small>}</span>
          {!filter && !enabled && <small>已停用</small>}
        </MenuItem>
      })}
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
    if (!filter) return visibleModels(project)
    const values = new Set<string>()
    for (const issue of issues) {
      if (issue.project !== project.id || !issue.productModel || productModelError(issue.productModel)) continue
      const model = productModelText(issue.productModel)
      if (model) values.add(model)
    }
    return [...values].sort(modelOrder.compare)
  }, [filter, issues, project])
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
          {!filter && value && <ModelGlyph icon={modelProfile(project, value).icon} name={value} />}
          <span className={'model-text truncate grow' + (!filter && !value ? ' dim' : '')}>{text}</span>
          <ChevronDown size={14} />
        </>
      }
    >
      {(close) => <ModelOptions models={models} value={value} filter={filter}
        choose={(next) => { onChange(next); close() }} />}
    </Popup>
  )
}

export function ProductModelInput({
  value, error, onChange, manage,
}: {
  value: string
  error: string
  onChange: (next: string) => void
  manage?: () => void
}) {
  const { project } = useApp()
  const model = productModelText(value)
  const retired = model && !canSelectModel(project, model)
  return (
    <div className="field model-field">
      <div className="model-heading">
        产品型号
        {manage && <button type="button" className="link" aria-haspopup="dialog" onClick={manage}>
          <Settings2 size={14} />型号管理
        </button>}
      </div>
      <ProductModelMenu value={model} onChange={(next) => onChange(next ?? '')} />
      {error && <small role="alert" className="model-error">{error}</small>}
      {!error && retired && <small role="status" className="dim">此型号已不可用，原记录保留</small>}
    </div>
  )
}
