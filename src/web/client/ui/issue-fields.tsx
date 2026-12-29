import type { ReactNode } from 'react'
import { ChevronDown, CircleCheck, CircleDashed, CircleDot, CircleStar, Clock3 } from 'lucide-react'
import { states, priorities, modules, environments, versions, tags } from '../../../shared/workspace.mjs'
import { canCollaborate } from '../../../shared/permissions.mjs'
import { useApp, type Field, type FilterField, type Issue } from '../core/workspace'
import { sampleFilterOptions } from '../features/issues/views.mjs'
import { MenuItem, Popup } from './controls'
import { Person } from './people'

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
export const tagColors = ['#f26360', '#4387fa', '#9771ef', '#f4a836', '#20b889', '#e967a7']

export function Status({ value }: { value: number }) {
  const Icon = [CircleDashed, CircleDot, Clock3, CircleCheck][value] || CircleStar
  return (
    <span className={'status s' + value}>
      <Icon size={14} strokeWidth={2.3} />
      {states[value]}
    </span>
  )
}
export function Priority({ value, full = false }: { value: number; full?: boolean }) {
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
      return versions[v]
    case 'environment':
      return environments[v]
    case 'sampleChanged':
    case 'sampleVerification':
      return sampleFilterOptions[field][v]
    case 'tag':
      return (
        <span className="tag-text">
          <i style={{ background: tagColors[v] }} />
          {tags[v]}
        </span>
      )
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
  ownerRequired,
  label,
  align,
}: {
  value?: number
  onChange: (v: number) => void
  trigger?: ReactNode
  className?: string
  choices?: number[]
  ownerRequired?: boolean
  label?: string
  align?: 'left' | 'right'
} & ({ field: Field; filter?: boolean } | { field: FilterField; filter: true })) {
  const { members, issues, user } = useApp()
  if (!filter && !canCollaborate(user)) {
    return <span className="read-value">{trigger ?? (value !== undefined && display(field, value))}</span>
  }
  const values = {
    state: states,
    priority: priorities,
    module: modules,
    version: versions,
    environment: environments,
    tag: tags,
    ...sampleFilterOptions,
  }
  const options =
    choices ??
    (field === 'owner'
      ? filter
        ? personFilterIds(issues, field, [0, ...members.map((m) => m.id)])
        : [...(ownerRequired ? [] : [0]), ...members.filter(canCollaborate).map((m) => m.id)]
      : field === 'reporter'
        ? personFilterIds(issues, field)
        : values[field].map((_, i) => i))
  return (
    <Popup
      name={label || fields[field]}
      align={align}
      wide={field === 'reporter' || field === 'owner' ? 240 : undefined}
      className={className ?? (filter ? 'btn filter' + (value === undefined ? '' : ' chosen') : 'select')}
      trigger={
        trigger ?? (
          <>
            {value === undefined ? fields[field] : display(field, value, !filter)}
            <ChevronDown size={14} />
          </>
        )
      }
    >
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
        </>
      )}
    </Popup>
  )
}
