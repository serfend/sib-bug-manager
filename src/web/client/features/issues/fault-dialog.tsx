import { useId, useState } from 'react'
import { Check, FolderKanban, Layers3, Search, Undo2, X } from 'lucide-react'
import {
  defaultPresetId, faultEntries, faultNameLimit, presetChain, presetNameLimit, projectPreset,
} from '../../../../shared/fault-catalog.mjs'
import { projectTree } from '../../../../shared/project-tree.mjs'
import type { FaultChange, FaultItem, FaultPreset } from '../../../../shared/workspace-types'
import { useApp } from '../../core/workspace'
import { IconButton, Modal } from '../../ui/controls'

export type FaultTask =
  | { type: 'newPreset' | 'editPreset' | 'removePreset' | 'apply' | 'overrides' }
  | { type: 'save'; item?: FaultItem; group?: FaultItem }
  | { type: 'remove'; item: FaultItem; count?: number }

function ProjectSelection({ preset, selected, select }: {
  preset: FaultPreset; selected: number[]; select: (ids: number[]) => void
}) {
  const { projects, project, faultCatalog } = useApp()
  const [query, search] = useState('')
  const rows = projectTree(projects).filter((row) => row.project.name.toLowerCase().includes(query.trim().toLowerCase()))
  return <>
    <div className="fault-search catalog-search">
      <Search size={16} />
      <input value={query} onChange={(e) => search(e.target.value)} placeholder="搜索项目" aria-label="搜索项目" />
      {query && <IconButton name="清空项目搜索" icon={X} onClick={() => search('')} />}
    </div>
    <div className="fault-projects">
      {rows.map(({ project: p, depth }) => {
        const applied = projectPreset(faultCatalog, p.id)
        const active = applied.id === preset.id
        return <label key={p.id} data-active={active}>
          {active ? <Check size={16} /> : <input type="checkbox" aria-label={p.name} checked={selected.includes(p.id)}
            onChange={(e) => select(e.target.checked ? [...selected, p.id] : selected.filter((id) => id !== p.id))} />
          }
          <FolderKanban size={16} style={{ marginLeft: Math.min(3, depth) * 10 }} />
          <span>{p.name}{project.id === p.id && <small>当前</small>}</span>
          {active ? <small className="fault-live"><Check size={13} />已应用</small> :
            <small className="truncate" title={applied.name}>{applied.name}</small>}
        </label>
      })}
      {!rows.length && <p role="status">没有匹配的项目</p>}
    </div>
    <p>将替换所选项目的故障分类，已归档的验证方案不变。</p>
  </>
}

export function FaultDialog({ task, preset, close }: {
  task: FaultTask; preset: FaultPreset; close: (result?: number) => void
}) {
  const { faultCatalog: catalog, projects, change } = useApp()
  const [rev] = useState(catalog.rev)
  const [busy, setBusy] = useState(false)
  const [selected, select] = useState<number[]>([])
  const form = useId()
  const { type } = task
  const item = task.type === 'save' || task.type === 'remove' ? task.item : undefined
  const group = task.type === 'save' ? task.group : undefined
  const isPreset = type === 'newPreset' || type === 'editPreset'
  const creating = type === 'newPreset'
  const inherited = !!item && !preset.items.some((i) => i.id === item.id)
  const field = isPreset ? '预设' : group || item?.groupId ? '故障小类' : '故障大类'
  const original = type === 'editPreset' ? preset.name : item?.name ?? ''
  const [name, setName] = useState(original)
  const [parent, setParent] = useState(creating ? preset.id : preset.parentId)
  const entry = name.trim()
  const chain = presetChain(catalog, preset)
  const base = chain.at(-2)
  const fromParent = base ? faultEntries(catalog, base) : []
  const assigned = projects.filter((p) => projectPreset(catalog, p.id).id === preset.id)
  const children = catalog.presets.filter((p) => p.parentId === preset.id)
  const rows = faultEntries(catalog, preset)
  const removing = type === 'remove' || type === 'removePreset'
  const verb = type === 'remove' && inherited ? '隐藏' : '删除'
  const title = type === 'apply' ? '应用到项目' : type === 'overrides' ? '继承调整' :
    type === 'removePreset' ? '删除预设' : type === 'remove' ? verb + field :
    (original ? '编辑' : '新建') + field
  const action = removing ? '确认' + verb : type === 'apply' ? '确认应用' : '保存'
  const duplicate = isPreset
    ? catalog.presets.some((p) => (creating || p.id !== preset.id) && p.name.toLowerCase() === entry.toLowerCase())
    : rows.some((i) => i.id !== item?.id && i.groupId === (group?.id ?? item?.groupId) &&
      i.name.toLowerCase() === entry.toLowerCase())
  const error = rev !== catalog.rev ? '故障分类已更新，请关闭后重新打开。' :
    type === 'removePreset' ? children.length ? '仍有子预设继承此预设，请先调整继承关系。' :
      assigned.length ? '请先为关联项目应用其他预设。' : '' :
      (isPreset || type === 'save') && duplicate ? '已存在同名' + field : ''
  const disabled = busy || !!error || (type === 'apply' ? !selected.length :
    (isPreset || type === 'save') && (!entry || (entry === original && parent === preset.parentId)))
  const cancel = () => { if (!busy) close() }
  async function submit(restoreId?: number) {
    if (disabled || (type === 'overrides' && !restoreId)) return
    const common = { kind: 'fault', rev, presetId: preset.id } as const
    let input: FaultChange
    if (type === 'apply') input = { ...common, action: 'apply', projectIds: selected }
    else if (type === 'overrides' && restoreId) input = { ...common, action: 'restore', id: restoreId }
    else if (type === 'removePreset') input = { ...common, action: 'removePreset' }
    else if (type === 'remove' && item) input = { ...common, action: 'remove', id: item.id }
    else if (isPreset) input = { ...common, action: 'preset', presetId: creating ? undefined : preset.id,
      name: entry, parentId: parent }
    else input = { ...common, action: 'save', id: item?.id, groupId: group?.id, name: entry }
    setBusy(true)
    const result = await change(input, type === 'apply' ? '已应用到 ' + selected.length + ' 个项目' :
      type === 'overrides' ? '已恢复继承' : removing ? '已' + verb : '已保存' + field)
    if (result !== undefined) close(result)
    else setBusy(false)
  }
  return <Modal title={title} small={type !== 'apply'} close={cancel} footer={<>
    {type === 'apply' && <small className="grow">已选 {selected.length} 个项目</small>}
    <button className="btn" disabled={busy} onClick={cancel}>{type === 'overrides' ? '关闭' : '取消'}</button>
    {type !== 'overrides' && <button type="submit" form={form} disabled={disabled}
      className={'btn primary' + (removing ? ' fault-danger' : '')}>{busy ? '提交中' : action}</button>}
  </>}>
    <form id={form} className="fault-form" onSubmit={(e) => { e.preventDefault(); void submit() }}>
      {!isPreset && <div className="fault-path">
        <Layers3 size={16} />{preset.name}{group && ' / ' + group.name}
      </div>}
      {type === 'apply' ? <ProjectSelection preset={preset} selected={selected} select={select} /> :
        type === 'overrides' ? preset.overrides.map((o) => {
          const source = fromParent.find((i) => i.id === o.id)
          const root = source?.groupId && fromParent.find((i) => i.id === source.groupId)
          return <div className="fault-override" key={o.id}>
            <div className="grow">{root ? root.name + ' / ' : ''}{source?.name}
              <small>{o.name ? '改名为「' + o.name + '」' : '已隐藏'}</small>
            </div>
            <button type="button" className="link" disabled={disabled} onClick={() => submit(o.id)}>
              <Undo2 size={14} />恢复继承
            </button>
          </div>
        }) : removing ? <>
          {type === 'removePreset' ? <p>确定删除此预设及其自定义分类吗？</p> :
            <p>确定{verb}「{item?.name}」{task.type === 'remove' && !!task.count && '及下属 ' + task.count + ' 个小类'}吗？</p>}
          <p>{inherited ? '仅在本预设及其子预设中隐藏，可在「继承调整」中恢复。' :
            '删除后无法恢复。'}已归档的验证方案不受影响。</p>
        </> : <>
          <label className="field">{field}名称
            <input value={name} onChange={(e) => setName(e.target.value)} disabled={busy} required
              placeholder={'请输入' + field + '名称'} maxLength={isPreset ? presetNameLimit : faultNameLimit} />
          </label>
          {isPreset && (creating || preset.id !== defaultPresetId) && <label className="field">继承自
            <select value={parent ?? ''} disabled={busy} onChange={(e) => setParent(Number(e.target.value) || undefined)}>
              <option value="">不继承（独立预设）</option>
              {projectTree(catalog.presets, creating ? undefined : preset.id).map(({ project: p, depth }) =>
                <option key={p.id} value={p.id}>{'　'.repeat(depth) + p.name}</option>)}
            </select>
          </label>}
          {isPreset && parent && <p>父预设的分类变更会同步到此预设，本地调整会保留。</p>}
          {inherited && <p>此项继承自「{base?.name}」。改名不会影响父预设。</p>}
        </>}
      {!creating && type !== 'apply' && type !== 'removePreset' && (assigned.length > 0 || children.length > 0) &&
        <p>关联 {assigned.length} 个项目、{children.length} 个子预设。</p>}
      {error && <div className="fault-error" role="alert">{error}</div>}
    </form>
  </Modal>
}
