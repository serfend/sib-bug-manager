import { useRef, useState, type Ref } from 'react'
import { ChevronDown, Search } from 'lucide-react'
import type { Member } from '../core/workspace'
import { MenuItem, Popup } from './controls'
import { PersonLabel } from './people'
import './member-picker.css'

// Non-member choices use 0 for an empty assignment and -1 for "all" or "unchanged".
type Option = Member | { id: number; name: string; role?: never; roleName?: never }

// Filters may include historical IDs that are no longer assignable.
export function memberOptions(members: Member[], ids: Iterable<number>, missing = '前成员 #'): Option[] {
  const people = new Map(members.map((m) => [m.id, m]))
  return Array.from(ids, (id) => people.get(id) ?? { id, name: id ? missing + id : '未分配' })
}

type MenuProps = {
  name: string
  options: Option[]
  selected?: number[]
  onChoose: (option: Option) => void
  searchRef?: Ref<HTMLInputElement>
}

export function MemberMenu({ name, options, selected, onChoose, searchRef }: MenuProps) {
  const [query, search] = useState('')
  const list = useRef<HTMLDivElement>(null)
  const term = query.trim().toLowerCase()
  const filtered = term ? options.filter((m) =>
    m.name.toLowerCase().includes(term) || (m.role && m.login?.toLowerCase().includes(term)) ||
    (m.roleName ?? m.role)?.toLowerCase().includes(term)) : options
  return <>
    <div className="member-tools">
      <label className="member-search">
        <Search size={15} aria-hidden="true" />
        <input type="search" ref={searchRef} aria-label={'搜索' + name} placeholder="搜索姓名、账号或角色" value={query}
          onChange={(e) => search(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.key !== 'ArrowDown') return
            e.preventDefault()
            list.current?.querySelector('button')?.focus()
          }} />
      </label>
    </div>
    <div className="member-options" ref={list}>
      {filtered.map((option) => (
        <MenuItem key={option.id} selected={selected?.includes(option.id)} onClick={() => onChoose(option)}>
          {option.id < 0 ? option.name :
            <PersonLabel member={option.role === undefined ? undefined : option} name={option.name} />}
          {option.role && <small className="truncate" title={option.login} aria-hidden="true">
            {option.login && option.login + ' · '}{option.roleName ?? option.role}
          </small>}
        </MenuItem>
      ))}
      {!filtered.length && <div className="menu-label">没有匹配的项目成员</div>}
    </div>
  </>
}

export function MemberPicker({ name, options, value, onChange, disabled, unavailable, compact, showRole }: {
  name: string
  options: Option[]
  value: number
  onChange: (id: number) => void
  disabled?: boolean
  unavailable?: string
  compact?: boolean
  showRole?: boolean
}) {
  const current = options.find((m) => m.id === value)
  const label = current ? current.name + (showRole && current.role ? ' · ' + (current.roleName ?? current.role) : '') :
    unavailable ?? '成员 #' + value + '（不可选）'
  return <Popup name={name} disabled={disabled} wide={300} className={compact ? 'member-picker' : 'select member-picker'}
    trigger={<>
      {compact || !current?.role ? <span className="truncate" title={label}>{label}</span> :
        <PersonLabel member={current} name={label} size={22} />}
      <ChevronDown size={14} />
    </>}>
    {(close) => <MemberMenu name={name} options={options} selected={[value]}
      onChoose={({ id }) => {
        if (!disabled && id !== value) onChange(id)
        close()
      }} />}
  </Popup>
}
