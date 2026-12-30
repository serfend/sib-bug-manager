import { useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Check, ChevronRight, CornerDownRight, EyeOff, Folder, FolderCheck, FolderOpen, GitFork, Layers3,
  ListTree, Pencil, Plus, Search, SlidersHorizontal, Trash2, X,
} from 'lucide-react'
import { defaultPresetId, faultGroups, projectPreset } from '../../../../shared/fault-catalog.mjs'
import { canChange } from '../../../../shared/permissions.mjs'
import { projectTree } from '../../../../shared/project-tree.mjs'
import type { FaultItem } from '../../../../shared/workspace-types'
import { useBrowse } from '../../core/journey'
import { useApp } from '../../core/workspace'
import { IconButton } from '../../ui/controls'
import { SearchForm } from '../../ui/search-form'
import { FaultDialog, type FaultTask } from './fault-dialog'
import './catalog-tools.css'
import './fault-management.css'

export function FaultManagement() {
  const { user, project, projects, faultCatalog: catalog } = useApp()
  const writable = canChange(user, 'fault')
  const applied = projectPreset(catalog, project.id)
  const [selected, select] = useBrowse<number | undefined>('faultPreset', undefined)
  const [index, focus] = useBrowse<number | undefined>('faultGroup', undefined)
  const [query, search] = useBrowse('faultQuery', '')
  const [task, edit] = useState<FaultTask>()
  const preset = (writable && catalog.presets.find((p) => p.id === selected)) || applied
  const parent = catalog.presets.find((p) => p.id === preset.parentId)
  const presets = writable ? projectTree(catalog.presets) : [{ project: applied, depth: 0 }]
  const groups = faultGroups(catalog, preset)
  const q = query.trim().toLowerCase()
  const matches = (item: FaultItem) => item.name.toLowerCase().includes(q)
  const visible = !q ? groups : groups.filter((g) => matches(g) || g.details.some(matches))
  const group = visible.find((g) => g.id === index) ?? visible[0]
  const details = group && q && !matches(group) ? group.details.filter(matches) : group?.details ?? []
  const total = groups.reduce((sum, g) => sum + g.details.length, 0)
  const counts = new Map<number, number>()
  for (const p of projects) {
    const id = projectPreset(catalog, p.id).id
    counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  function choose(id?: number) {
    select(id)
    focus(undefined)
    search('')
  }
  function done(result?: number) {
    if (result !== undefined) {
      search('')
      if (task?.type === 'newPreset') choose(result)
      if (task?.type === 'removePreset') choose()
      if (task?.type === 'save') focus(task.group?.id ?? task.item?.groupId ?? result)
    }
    edit(undefined)
  }
  function controls(item: FaultItem, count?: number) {
    if (!writable) return null
    const local = preset.items.some((i) => i.id === item.id)
    return <div className="fault-actions">
      <IconButton icon={Pencil} name={'编辑 ' + item.name}
        onClick={() => edit({ type: 'save', item, group: item.groupId ? group : undefined })} />
      <IconButton icon={local ? Trash2 : EyeOff} name={(local ? '删除 ' : '隐藏 ') + item.name}
        onClick={() => edit({ type: 'remove', item, count })} />
    </div>
  }
  function heading(name: string, count: number, add?: FaultTask) {
    return <div className="fault-column-heading">
      <h3>{name}<small>{count}</small></h3>
      {writable && add && <button className="link" aria-label={'新建' + name.replace('模板', '')}
        onClick={() => edit(add)}><Plus size={15} />新建</button>}
    </div>
  }
  const empty = <div className="empty" role="status">
    {q ? <><Search />未找到匹配的分类<button className="link" onClick={() => search('')}>清空搜索</button></> :
      <><ListTree />暂无故障大类</>}
  </div>
  return <section className="fault-management" aria-label="故障分类目录">
    <SearchForm className="fault-toolbar" label="故障分类筛选" onReset={() => search('')}
      extra={writable && <button className="btn primary" onClick={() => edit({ type: 'apply' })}>
        <FolderCheck size={16} />应用到项目
      </button>}>
      <div className="fault-summary">
        <div className="fault-title">
          <h2 className="truncate" title={preset.name}>{preset.name}</h2>
          {writable && <div className="fault-actions">
            <IconButton icon={Pencil} name="编辑预设" onClick={() => edit({ type: 'editPreset' })} />
            {preset.id !== defaultPresetId &&
              <IconButton icon={Trash2} name="删除预设" onClick={() => edit({ type: 'removePreset' })} />}
          </div>}
          {applied.id === preset.id && <small className="fault-live"><Check size={13} />当前项目使用中</small>}
        </div>
        <div className="fault-meta">
          {parent && <button title={parent.name} onClick={() => choose(parent.id)}>
            <GitFork size={13} /><span className="truncate">继承自 {parent.name}</span>
          </button>}
          <span>{groups.length} 个大类</span><span>{total} 个小类</span>
          {writable && !!preset.overrides.length && <button className="link" onClick={() => edit({ type: 'overrides' })}>
            <SlidersHorizontal size={13} />继承调整 ({preset.overrides.length})
          </button>}
        </div>
      </div>
      <div className="catalog-search">
        <Search size={16} /><input value={query} aria-label="搜索故障分类" placeholder="搜索大类或小类"
          onChange={(e) => search(e.target.value)} />
        {query && <IconButton name="清空搜索" icon={X} onClick={() => search('')} />}
      </div>
    </SearchForm>
    <div className="fault-browser">
      <div className="fault-presets">
        {heading('模板预设', presets.length, { type: 'newPreset' })}
        <div className="fault-scroll">
          {presets.map(({ project: p, depth }) => <button key={p.id} className="fault-preset" aria-label={p.name}
            aria-pressed={p.id === preset.id} onClick={() => choose(p.id)} title={p.name}>
            {depth > 0 && <CornerDownRight size={15} style={{ marginLeft: Math.min(depth - 1, 3) * 10 }} />}
            <div className="fault-symbol"><Layers3 size={18} /></div>
            <div className="grow">
              <strong className="truncate">{p.name}</strong>
              <small>{p.id === defaultPresetId && '默认 · '}{counts.get(p.id) ?? 0} 个项目</small>
            </div>
            {applied.id === p.id && <Check className="fault-tick" size={16} aria-label="当前项目预设" />}
          </button>)}
        </div>
        <div className="fault-compact field">
          <select aria-label="模板预设" value={preset.id} onChange={(e) => choose(Number(e.target.value))}>
            {presets.map(({ project: p, depth }) => <option key={p.id} value={p.id}>
              {'　'.repeat(depth) + p.name + (p.id === applied.id ? ' (当前)' : '')}
            </option>)}
          </select>
        </div>
      </div>
      <div className="fault-groups">
        {heading('故障大类', visible.length, { type: 'save' })}
        <div className="fault-scroll">
          {visible.map((g) => {
            const active = g === group
            const Icon = active ? FolderOpen : Folder
            return <div key={g.id} className="fault-group" data-current={active}>
              <button aria-pressed={active} aria-label={g.name} title={g.name} onClick={() => focus(g.id)}>
                <Icon size={17} /><span className="truncate">{g.name}</span><small>{g.details.length}</small>
              </button>
              {controls(g, g.details.length)}
              <ChevronRight size={15} />
            </div>
          })}
          {!group && empty}
        </div>
        {group ? <div className="fault-compact field">
          <select aria-label="故障大类" value={group.id} onChange={(e) => focus(Number(e.target.value))}>
            {visible.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
          {controls(group, group.details.length)}
        </div> : <div className="fault-compact">{empty}</div>}
      </div>
      <div className="fault-details" data-empty={!group}>
        {heading('故障小类', details.length, group && { type: 'save', group })}
        <div className="fault-scroll" key={group?.id}>
          {details.map((item, i) => {
            const source = catalog.presets.find((p) => p.id === item.source)
            return <div key={item.id} className="fault-detail">
              <small className="fault-number">{String(i + 1).padStart(2, '0')}</small>
              <div className="grow">{item.name}</div>
              {parent && <small className="fault-origin truncate" title={source?.name}>
                {source !== preset ? <>继承<span>自 {source?.name}</span></> :
                  preset.overrides.some((o) => o.id === item.id) ? '已调整' : '自定义'}
              </small>}
              {controls(item)}
            </div>
          })}
          {!details.length && <div className="empty"><ListTree />{group ? '暂无故障小类' : '未选择大类'}</div>}
        </div>
      </div>
    </div>
    {task && writable && createPortal(<FaultDialog task={task} preset={preset} close={done} />, document.body)}
  </section>
}
