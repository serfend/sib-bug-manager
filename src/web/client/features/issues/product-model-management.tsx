import { useMemo, useState } from 'react'
import { Check, ChevronDown, EyeOff, FolderKanban, ListFilter, Pencil, Plus, Search, Settings2, Trash2 } from 'lucide-react'
import { canManageProductModels } from '../../../../shared/permissions.mjs'
import { builtInModels, modelProfile, productModelsFor, productModelText } from '../../../../shared/product-model.mjs'
import { usePageGuard, type DraftStatus } from '../../core/draft-guard'
import { pages } from '../../core/navigation'
import { useBrowse } from '../../core/journey'
import { useApp } from '../../core/workspace'
import { IconButton, MenuItem, Modal, Popup, SelectionGroup } from '../../ui/controls'
import { SearchForm } from '../../ui/search-form'
import { matchesModel, ModelGlyph, ModelOptions, modelLabel, visibleModels } from './product-model'
import { ModelAction, type ModelTask } from './product-model-dialog'
import './catalog-tools.css'
import './product-model-management.css'

export const modelManagement = '产品型号管理'

export function PlanModelField({ value, unavailable, disabled, manage, onChange }: {
  value?: string; unavailable: boolean; disabled: boolean
  manage: () => void; onChange: (model?: string) => void
}) {
  const { user, project } = useApp()
  const models = visibleModels(project)
  const builtIns = models.filter((model) => builtInModels.includes(model))
  const custom = models.filter((model) => !builtInModels.includes(model))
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
      {builtIns.map((model) => {
        const { alias, enabled, icon } = modelProfile(project, model)
        return <button key={model} type="button" disabled={disabled || !enabled}
          title={enabled ? alias || model : '已停用'} aria-pressed={value === model}
          onClick={() => onChange(value === model ? undefined : model)}>
          {value === model ? <Check size={15} /> : icon && <ModelGlyph icon={icon} name={model} size={15} />}
          {model}
        </button>
      })}
      {(custom.length > 0 || selected) && <Popup name="选择自定义型号" tip={selected || '自定义型号'}
        disabled={disabled} wide={260} align="right" className={selected ? 'chosen' : ''}
        trigger={<>
          {selected && <ModelGlyph icon={modelProfile(project, selected).icon} name={selected} />}
          <span className="truncate grow">{selected ? modelLabel(selected) : '自定义型号'}</span><ChevronDown size={14} />
        </>}>
        {(close) => <ModelOptions models={custom} value={selected} filter={false}
          choose={(next) => { onChange(next || undefined); close() }} />}
      </Popup>}
    </SelectionGroup>
    {!models.length && !value && <small>暂无可选型号</small>}
    {unavailable && <div className="model-error" role="alert">型号「{value}」已不可用，请重选或
      <button type="button" className="link" disabled={disabled} onClick={() => onChange()}>清空型号</button>。
    </div>}
  </div>
}

type Counts = { issues: number; plans: number }
type ManagerProps = {
  close?: () => void; select?: (name: string) => void; background?: DraftStatus; current?: string; fromIssue?: boolean
}
const scopes = ['全部', '系统内置', '自定义']
const states = ['全部状态', '已启用', '已停用', '已隐藏']

export function ProductModelManagement({ close, select, background, current, fromIssue }: ManagerProps) {
  const { user, project, issues, go } = useApp()
  const [query, search] = useBrowse('modelQuery', '')
  const [scope, filter] = useBrowse('modelScope', 0)
  const [state, showState] = useBrowse('modelState', 0)
  const [task, edit] = useState<ModelTask>()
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
    return [...counts].map(([name, counts]) => ({
      name, counts, builtIn: builtInModels.includes(name), profile: modelProfile(project, name),
    }))
  }, [issues, project])
  usePageGuard(task ? undefined : background)
  if (!canManageProductModels(user)) return <div role="alert" className="empty">当前账号无权管理产品型号</div>
  const term = query.trim().toLowerCase()
  const rows = catalog.filter(({ name, builtIn, profile }) => (!scope || scope === (builtIn ? 1 : 2)) &&
    (!state || (state === 3 ? profile.hidden : state === (profile.enabled ? 1 : 2))) && matchesModel(name, profile, term))
  const totals = [catalog.length, builtInModels.length, catalog.length - builtInModels.length]
  const action = task && <ModelAction task={task} background={background} fromIssue={fromIssue}
    select={select} close={(saved) => {
      if (saved && task.action === 'add') { search(''); filter(0); showState(0) }
      edit(undefined)
    }} />
  const add = <button className="btn primary" onClick={() => edit({ action: 'add' })}>
    <Plus size={16} />新增型号
  </button>
  const list = <section className="model-catalog" aria-label="型号目录">
    {close && <div className="catalog-project"><FolderKanban size={15} />{project.name}</div>}
    <SearchForm className="catalog-tools" label="产品型号筛选" extra={add}
      onReset={() => { search(''); filter(0); showState(0) }}>
      {!close && <SelectionGroup className="catalog-scopes" aria-label="型号来源">
        {scopes.map((label, index) => <button key={label} aria-pressed={index === scope}
          onClick={() => filter(index)}>{label}<small>{totals[index]}</small></button>)}
      </SelectionGroup>}
      <label className="catalog-search" title="搜索型号、别名、标签或简介">
        <Search size={16} /><input type="search" aria-label="搜索产品型号" value={query}
          onChange={(e) => search(e.target.value)} />
        {!query && <span aria-hidden="true">搜索型号<span>、别名、标签或简介</span></span>}
      </label>
      <Popup name="筛选型号状态" tip={states[state]} className={'btn model-filter' + (state ? ' chosen' : '')}
        align="right" wide={146} trigger={<><ListFilter size={16} /><span>{states[state]}</span><ChevronDown size={13} /></>}>
        {(dismiss) => states.map((label, index) => <MenuItem key={label} selected={state === index}
          onClick={() => { showState(index); dismiss() }}>{label}</MenuItem>)}
      </Popup>
    </SearchForm>
    <div className="catalog-list" role="table" aria-label="产品型号列表">
      <div className="catalog-row catalog-head" role="row">
        {['产品型号', '标签', '状态', '关联缺陷', '归档版本', '操作'].map((label) =>
          <span role="columnheader" key={label}>{label}</span>)}
      </div>
      {rows.map(({ name, counts, builtIn, profile }) => (
        <div className="catalog-row" role="row" key={name} data-origin={builtIn ? 'system' : 'project'}>
          <div role="cell" className="catalog-identity">
            <i className="model-glyph"><ModelGlyph icon={profile.icon} name={name} size={19} /></i>
            <div className="grow">
              <div className="catalog-name">
                <strong>{modelLabel(name)}</strong>
                <span className="catalog-source">{builtIn ? '系统内置' : '自定义'}</span>
              </div>
              {profile.alias && <div className="catalog-alias">{profile.alias}</div>}
              {profile.description && <div className="catalog-description truncate" title={profile.description}>{profile.description}</div>}
            </div>
          </div>
          <div role="cell" className="catalog-tags">
            {profile.tags.map((tag) => <span key={tag} className="model-tag">{tag}</span>)}
          </div>
          <div role="cell" className="catalog-status">
            <span data-enabled={profile.enabled}>{profile.enabled ? '已启用' : '已停用'}</span>
            {profile.hidden && <span><EyeOff size={13} />已隐藏</span>}
          </div>
          <span role="cell" className="catalog-usage"><small>关联缺陷 </small>{counts.issues && !close
            ? <button className="link catalog-count" title={'查看 ' + name + ' 的缺陷'}
              aria-label={'查看 ' + name + ' 的 ' + counts.issues + ' 个缺陷'} onClick={() => go(pages[1], { productModel: name })}>
              {counts.issues}
            </button> : counts.issues}</span>
          <span role="cell" className="catalog-usage"><small>归档版本 </small>{counts.plans}</span>
          <div role="cell" className="catalog-actions">
            <IconButton name={'编辑 ' + name} icon={Pencil} onClick={() => edit({ action: 'edit', previous: name, counts, profile })} />
            {!builtIn && <IconButton name={'移除 ' + name} icon={Trash2}
              onClick={() => edit({ action: 'remove', previous: name, counts, profile })} />}
            {select && <button className="link" aria-label={'选用 ' + name} aria-pressed={current === name}
              disabled={!profile.enabled || profile.hidden}
              onClick={() => select(name)}>{current === name ? <><Check size={14} />已选</> : '选用'}</button>}
          </div>
        </div>
      ))}
    </div>
    {!rows.length && <div className="empty" role="status"><Search />{term || state ? '没有匹配的型号' : '暂无自定义型号'}
      {!!(term || state) && <button className="link" onClick={() => { search(''); showState(0) }}>清空筛选</button>}</div>}
  </section>
  if (!close) return <>{list}{action}</>
  return <>
    <div hidden={!!task}>
      <Modal title={modelManagement} close={close}
        footer={<button className="btn" onClick={close}>{fromIssue ? '返回缺陷' : '返回方案'}</button>}>{list}</Modal>
    </div>
    {action}
  </>
}
