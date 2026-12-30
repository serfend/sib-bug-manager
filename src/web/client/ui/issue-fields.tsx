import type { ReactNode } from 'react'
import {
  ChevronDown, CircleCheck, CircleDashed, CircleDot, CirclePause, CircleStar, CircleX,
  Clock3, PackageCheck, RotateCcw, type LucideIcon,
} from 'lucide-react'
import { statesFor, prioritiesFor, modules, environmentsFor } from '../../../shared/workspace.mjs'
import { historical, tagGroups, tagsFor } from '../../../shared/issue-tags.mjs'
import { canWriteIssues } from '../../../shared/permissions.mjs'
import { useApp, type Field, type FilterField, type Issue } from '../core/workspace'
import { sampleFilterOptions } from '../features/issues/views.mjs'
import { MenuItem, Popup } from './controls'
import { OwnerPicker } from './owner-picker'
import { VersionMenu, VersionText } from './version-picker'
import { MemberAvatar, Person } from './people'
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
    const id = issue[field]
    if (Number.isSafeInteger(id) && id > 0) ids.add(id)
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
  value,
  onChange,
  filter = false,
  trigger,
  className,
  choices,
  menuEnd,
  ownerRequired,
  label,
  align,
}: {
  value?: number
  onChange: (v: number) => void
  trigger?: ReactNode
  className?: string
  choices?: number[]
  menuEnd?: (close: () => void) => ReactNode
  ownerRequired?: boolean
  label?: string
  align?: 'left' | 'right'
} & ({ field: Field; filter?: boolean } | { field: FilterField; filter: true })) {
  const { members, issues, user, project } = useApp()
  const ownAssignment = field === 'owner' && !filter && value === user.id && trigger !== undefined
  const ownerName = ownAssignment && <span className="truncate" title={user.name}>{user.name}</span>
  function assignment(control: ReactNode) {
    return <span className="person"><MemberAvatar member={user} size={24} />{control}</span>
  }
  if (!filter && !canWriteIssues(user, project.id)) {
    if (ownAssignment) return assignment(ownerName)
    return <span className="read-value">{trigger ?? (value !== undefined && display(field, value))}</span>
  }
  const button = {
    name: label || fields[field],
    align,
    className: className ?? (filter ? 'btn filter' + (value === undefined ? '' : ' chosen') : 'select'),
    trigger: ownAssignment ? ownerName : trigger ?? <>
      {value === undefined ? fields[field] :
        !filter && field === 'owner' && !value && project.defectProfile === 'gsx'
          ? '请选择' : display(field, value, !filter)}
      <ChevronDown size={14} />
    </>,
  }
  if (field === 'version') return (
    <Popup {...button} key={project.id} wide={276} align={align ?? 'right'}>
      {(close) => <VersionMenu value={value} filter={filter} choices={choices}
        choose={(id) => { onChange(id); close() }} />}
    </Popup>
  )
  const values = {
    state: statesFor(project.workflow),
    priority: prioritiesFor(project.defectProfile),
    module: modules,
    environment: environmentsFor(project.defectProfile),
    ...sampleFilterOptions,
  }
  const options =
    choices ??
    (field === 'owner'
      ? filter
        ? personFilterIds(issues, field, [0, ...members.map((m) => m.id)])
        : [...(ownerRequired || project.defectProfile === 'gsx' ? [] : [0]), ...members.filter((m) => canWriteIssues(m, project.id)).map((m) => m.id)]
      : field === 'reporter'
        ? personFilterIds(issues, field)
        : field === 'tag' ? tagChoices() : values[field].map((_, i) => i))
  function tagChoices() {
    const tags = tagsFor(project.tagCatalog)
    const used = new Set(issues.flatMap((i) => i.tags))
    return [...tagGroups(tags).flatMap(({ root, children }) => [root, ...children]),
      ...tags.filter((t) => historical(t) && (used.has(t.id) || t.id === value))].map((t) => t.id)
  }
  // Keep invitations out of filters, quick edits and bulk actions.
  if (field === 'owner' && !filter && trigger === undefined && value !== undefined && !choices) {
    return <OwnerPicker key={project.id} button={button} options={options} value={value} onChange={onChange} />
  }
  const picker = (
    <Popup {...button} wide={field === 'reporter' || field === 'owner' ? 240 : undefined}>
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
  return ownAssignment ? assignment(picker) : picker
}
