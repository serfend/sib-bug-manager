import type { ReactNode } from 'react'
import {
  ChevronDown, CircleCheck, CircleDashed, CircleDot, CirclePause, CircleStar, CircleX,
  Clock3, PackageCheck, RotateCcw, type LucideIcon,
} from 'lucide-react'
import { statesFor, prioritiesFor, modules, environmentsFor } from '../../../shared/workspace.mjs'
import { historical, tagGroups, tagsFor } from '../../../shared/issue-tags.mjs'
import { canWriteIssues } from '../../../shared/permissions.mjs'
import { ownerIds } from '../../../shared/issue-owners.mjs'
import { useApp, type Field, type FilterField, type Issue } from '../core/workspace'
import { sampleFilterOptions } from '../features/issues/views.mjs'
import { MenuItem, Popup } from './controls'
import { MemberMenu, memberOptions } from './member-picker'
import { VersionMenu, VersionText } from './version-picker'
import { Person } from './people'
import './workflow-status.css'

export const fields: Record<FilterField, string> = {
  state: '状态',
  priority: '优先级',
  owner: '负责人',
  reporter: '创建人',
  module: '所属模块',
  version: '版本',
  environment: '环境',
  tag: '标签',
  sampleChanged: '样品是否变更',
  sampleVerification: '验证类型',
}
function TagText({ id }: { id: number }) {
  const tags = tagsFor(useApp().project.tagCatalog)
  const tag = tags[id]
  if (!tag) return null
  const title = tag.parentId !== undefined ? tags[tag.parentId].name + ' / ' + tag.name : tag.name
  return <span className="tag-text" title={title}>
    <i style={{ background: tag.color }} /><span className="truncate">{tag.name}</span>
  </span>
}

const badges: Record<string, { icon: LucideIcon; tone: string }> = {
  重新打开: { icon: RotateCcw, tone: 'reopened' },
  已发布: { icon: PackageCheck, tone: 'released' },
  已拒绝: { icon: CircleX, tone: 'rejected' },
  挂起: { icon: CirclePause, tone: 'suspended' },
}

export function Status({ value, workflow }: { value: number; workflow?: Issue['workflow'] }) {
  const current = useApp()?.project.workflow
  const label = statesFor(workflow ?? current)[value]
  const badge = badges[label]
  const Icon = badge?.icon ?? [CircleDashed, CircleDot, Clock3, CircleCheck][value] ?? CircleStar
  return (
    <span className={'status s' + value} data-tone={badge?.tone}>
      <Icon size={14} strokeWidth={2.3} />
      {label}
    </span>
  )
}
export function Priority({ value, full = false }: { value: number; full?: boolean }) {
  const priorities = prioritiesFor(useApp()?.project.defectProfile)
  return (
    <span className={'priority p' + value} title={priorities[value]}>
      <span className="signal">
        <i />
        <i />
        <i />
      </span>
      P{value}
      {full && ' ' + priorities[value]}
    </span>
  )
}

function Environment({ value }: { value: number }) {
  return environmentsFor(useApp()?.project.defectProfile)[value]
}

function personFilterIds(issues: Issue[], field: 'owner' | 'reporter', initial: number[] = []) {
  const ids = new Set(initial)
  for (const issue of issues) {
    for (const id of field === 'owner' ? ownerIds(issue) : [issue.reporter]) {
      if (Number.isSafeInteger(id) && id > 0) ids.add(id)
    }
  }
  return [...ids]
}

export function display(field: FilterField, v: number, full = false): ReactNode {
  switch (field) {
    case 'state':
      return <Status value={v} />
    case 'priority':
      return <Priority value={v} full={full} />
    case 'owner':
      return <Person id={v} />
    case 'reporter':
      return <Person id={v} source="directory" />
    case 'module':
      return modules[v]
    case 'version':
      return <VersionText id={v} />
    case 'environment':
      return <Environment value={v} />
    case 'sampleChanged':
    case 'sampleVerification':
      return sampleFilterOptions[field][v]
    case 'tag':
      return <TagText id={v} />
  }
}
export function Picker({
  field,
  readOnly,
  value,
  onChange,
  filter = false,
  trigger,
  className,
  choices,
  menuEnd,
  label,
  align,
}: {
  value?: number
  readOnly?: boolean
  onChange: (v: number) => void
  trigger?: ReactNode
  className?: string
  choices?: number[]
  menuEnd?: (close: () => void) => ReactNode
  label?: string
  align?: 'left' | 'right'
} & ({ field: Exclude<Field, 'owner'>; filter?: boolean } | { field: FilterField; filter: true })) {
  const { members, directory, issues, user, project } = useApp()
  if (!filter && (readOnly || !canWriteIssues(user, project.id))) {
    return <span className="read-value">{trigger ?? (value !== undefined && display(field, value))}</span>
  }
  const button = {
    name: label || fields[field],
    align,
    className: className ?? (filter ? 'btn filter' + (value === undefined ? '' : ' chosen') : 'select'),
    trigger: trigger ?? <>
      {value === undefined ? fields[field] : display(field, value, !filter)}
      <ChevronDown size={14} />
    </>,
  }
  if (field === 'version') return (
    <Popup {...button} key={project.id} wide={276} align={align ?? 'right'}>
      {(close) => <VersionMenu value={value} filter={filter} choices={choices}
        choose={(id) => { onChange(id); close() }} />}
    </Popup>
  )
  if (field === 'owner' || field === 'reporter') {
    const owner = field === 'owner'
    const ids = choices ?? personFilterIds(issues, field, owner ? [0, ...members.map((m) => m.id)] : [])
    return <Popup {...button} key={project.id} wide={300}>
      {(close) => <>
        <MemberMenu name={fields[field]} selected={[value ?? -1]}
          options={[{ id: -1, name: '全部' + fields[field] }, ...memberOptions(owner ? members : directory, ids)]}
          onChoose={({ id }) => { onChange(id); close() }} />
        {menuEnd?.(close)}
      </>}
    </Popup>
  }
  const values = {
    state: statesFor(project.workflow),
    priority: prioritiesFor(project.defectProfile),
    module: modules,
    environment: environmentsFor(project.defectProfile),
    ...sampleFilterOptions,
  }
  const options = choices ?? (field === 'tag' ? tagChoices() : values[field].map((_, i) => i))
  function tagChoices() {
    const tags = tagsFor(project.tagCatalog)
    const used = new Set(issues.flatMap((i) => i.tags))
    return [...tagGroups(tags).flatMap(({ root, children }) => [root, ...children]),
      ...tags.filter((t) => historical(t) && (used.has(t.id) || t.id === value))].map((t) => t.id)
  }
  return (
    <Popup {...button}>
      {(close) => (
        <>
          {filter && (
            <MenuItem
              selected={value === undefined}
              onClick={() => {
                onChange(-1)
                close()
              }}
            >
              全部{fields[field]}
            </MenuItem>
          )}
          {options.map((v) => (
            <MenuItem
              key={v}
              selected={v === value}
              onClick={() => {
                onChange(v)
                close()
              }}
            >
              {display(field, v, true)}
            </MenuItem>
          ))}
          {menuEnd?.(close)}
        </>
      )}
    </Popup>
  )
}
