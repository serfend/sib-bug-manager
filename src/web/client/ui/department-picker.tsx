import { useId, useLayoutEffect, useRef, useState, type AriaAttributes } from 'react'
import { createPortal } from 'react-dom'
import {
  Building2, Check, ChevronDown, CornerDownRight, Network, Search, SearchX,
  UserRoundMinus, UsersRound, X, type LucideIcon,
} from 'lucide-react'
import { usePopupPosition } from './controls'
import './department-picker.css'

type Key = string | number | undefined
export type DepartmentChoice<T extends Key> = {
  value: T
  name: string
  path?: string
  depth?: number
  detail?: string
  kind?: 'all' | 'root' | 'unassigned' | 'pending'
}
const icons: Record<NonNullable<DepartmentChoice<Key>['kind']>, LucideIcon> = {
  all: UsersRound, root: Network, unassigned: UserRoundMinus, pending: CornerDownRight,
}

type Props<T extends Key> = {
  label: string
  options: DepartmentChoice<T>[]
  value: T
  onChange: (value: T) => void
  placeholder?: string
  disabled?: boolean
  compact?: boolean
}
type TextProps = Pick<AriaAttributes, 'aria-invalid' | 'aria-describedby'> & {
  name?: string
  maxLength: number
  onInput: (text: string) => void
  loading?: boolean
  failed?: boolean
}

// Only name-based fields can accept values outside the directory.
export function DepartmentInput(props: Props<string> & Omit<TextProps, 'onInput'>) {
  return <DepartmentPicker {...props} onInput={props.onChange} />
}

function highlight(name: string, term: string) {
  const index = name.toLowerCase().indexOf(term)
  if (!term || index === -1) return name
  return <>{name.slice(0, index)}<mark>{name.slice(index, index + term.length)}</mark>{name.slice(index + term.length)}</>
}

export function DepartmentPicker<T extends Key>({
  label, value, options, onChange, placeholder = '请选择部门', disabled, compact,
  onInput, maxLength, name, loading, failed, ...aria
}: Props<T> & Partial<TextProps>) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [query, search] = useState<string>()
  const [cursor, move] = useState<number>()
  const open = query !== undefined && !disabled
  const term = query?.trim().toLowerCase() ?? ''
  const selected = onInput ? String(value) : options.find(item => item.value === value)?.name
  const matches = !term ? options : options.filter(item =>
    item.name.toLowerCase().includes(term) || item.path?.toLowerCase().includes(term))
  const current = open ? matches.findIndex(item => term ? item.name.toLowerCase() === term : item.value === value) : -1
  const active = cursor ?? (term && current < 0 ? 0 : current)
  const style = usePopupPosition(input, list, open, 'anchor', 'left', 324)
  useLayoutEffect(() => {
    if (!open) return
    const target = list.current?.children[active]
    if (target) target.scrollIntoView({ block: 'nearest' })
    else if (list.current) list.current.scrollTop = 0
  }, [active, open, term])

  function close() {
    search(undefined)
    move(undefined)
  }
  useLayoutEffect(() => {
    if (!open) return
    // Handle Escape before the parent dialog's document-level focus trap.
    function dismiss(event: KeyboardEvent) {
      if (event.target !== input.current || event.key !== 'Escape' || event.isComposing) return
      event.preventDefault()
      event.stopPropagation()
      close()
    }
    window.addEventListener('keydown', dismiss, true)
    return () => window.removeEventListener('keydown', dismiss, true)
  }, [open])

  function show() {
    input.current?.focus()
    if (onInput) input.current?.select()
    search('')
  }
  function choose(item: DepartmentChoice<T>) {
    if (item.value !== value) onChange(item.value)
    close()
  }
  const clear = !!(onInput ? value : query)
  const Icon = open ? Search : Building2
  return <span className="department-picker" data-compact={compact} data-open={open}>
    <Icon aria-hidden size={16} />
    <input {...aria} ref={input} name={name} role="combobox" autoComplete="off" spellCheck={false}
      aria-label={label} aria-expanded={open} aria-autocomplete="list" aria-controls={open ? id : undefined}
      aria-activedescendant={open && matches[active] ? id + '-' + active : undefined}
      disabled={disabled} maxLength={maxLength} title={!open ? selected : undefined}
      value={open && !onInput ? query : selected ?? ''}
      placeholder={open ? onInput ? '搜索或输入部门' : '搜索部门' : placeholder}
      onFocus={e => { if (!onInput) e.currentTarget.select() }}
      onBlur={close} onClick={() => { if (!open) show() }}
      onChange={e => {
        move(undefined)
        search(e.target.value)
        onInput?.(e.target.value)
      }}
      onKeyDown={e => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault()
          if (!open) show()
          if (matches.length) {
            const start = active < 0 && e.key === 'ArrowUp' ? 0 : active
            move((start + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length)
          }
        } else if (e.key === 'Enter' && (open || !onInput)) {
          e.preventDefault()
          if (!open) show()
          else if (matches[active]) choose(matches[active])
          else if (onInput) close()
        }
      }} />
    {clear && !disabled && <button type="button" className="department-clear" tabIndex={-1}
      title={onInput ? '清空选择' : '清空搜索'} onMouseDown={e => e.preventDefault()}
      onClick={() => { onInput?.(''); move(undefined); show() }}><X size={14} /></button>}
    <button type="button" className="department-toggle" disabled={disabled} tabIndex={-1}
      title={open ? '收起列表' : '展开列表'} onMouseDown={e => e.preventDefault()}
      onClick={open ? close : show}><ChevronDown size={15} /></button>
    {open && createPortal(<div ref={list} id={id} role="listbox" aria-label={label + '选项'}
      className="popup department-options" style={style} onMouseDown={e => e.preventDefault()}
      onClick={e => e.stopPropagation()}>
      {matches.map((item, index) => {
        const ItemIcon = item.kind ? icons[item.kind] : item.depth ? CornerDownRight : Building2
        return <div key={typeof item.value + ':' + item.value} id={id + '-' + index} role="option"
          aria-selected={item.value === value} data-active={index === active} data-kind={item.kind}
          style={{ paddingLeft: 10 + (term ? 0 : Math.min(5, item.depth ?? 0) * 15) }}
          title={item.path ? item.path + ' / ' + item.name : item.name}
          onClick={() => choose(item)}>
          <ItemIcon size={16} />
          <span className="grow">{highlight(item.name, term)}
            {term && item.path && <small>{highlight(item.path, term)}</small>}
          </span>
          {item.detail && <small>{item.detail}</small>}
          {item.value === value && <Check size={16} />}
        </div>
      })}
      {!matches.length && <div role="status">
        <SearchX size={17} />
        {loading ? '正在加载部门…' : failed ? '部门列表加载失败' : term ? '没有匹配的部门' : '暂无可选部门'}
      </div>}
    </div>, document.body)}
  </span>
}
