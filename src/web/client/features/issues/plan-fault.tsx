import { useLayoutEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Settings2 } from 'lucide-react'
import { faultGroups, faultNameLimit, projectPreset } from '../../../../shared/fault-catalog.mjs'
import type { PlanFields } from '../../../../shared/workspace-types'
import { useApp } from '../../core/workspace'
import { IconButton } from '../../ui/controls'

type Choice = { id: number; name: string; group?: string }

export function PlanFault({ id, field, label, placeholder, disabled, plan, set, manage }: {
  id: string; field: 'faultGroup' | 'faultDetail'; label: string; placeholder: string; disabled: boolean
  plan: PlanFields; set: (plan: PlanFields) => void; manage?: () => void
}) {
  const { faultCatalog, project } = useApp()
  const preset = projectPreset(faultCatalog, project.id)
  const groups = faultGroups(faultCatalog, preset)
  const detail = field === 'faultDetail'
  const current = plan.faultGroup?.trim()
  const value = plan[field] ?? ''
  const options: Choice[] = detail ? groups.filter((g) => !current || current === g.name)
    .flatMap((g) => g.details.map((item) => ({ ...item, group: g.name }))) : groups
  const input = useRef<HTMLInputElement>(null)
  const [open, show] = useState(false)
  const [filter, search] = useState('')
  const [cursor, point] = useState(-1)
  const choices = filter ? options.filter((o) => o.name.toLowerCase().includes(filter)) : options
  const visible = open && choices.length > 0 && !disabled
  const active = visible && choices[cursor] ? id + '-' + choices[cursor].id : undefined
  useLayoutEffect(() => {
    if (active) document.getElementById(active)?.scrollIntoView({ block: 'nearest' })
  }, [active])
  useLayoutEffect(() => {
    if (!visible) return
    // The first Escape belongs to the suggestions, not to the archive modal.
    function dismiss(e: KeyboardEvent) {
      if (e.key !== 'Escape' || e.isComposing) return
      e.preventDefault()
      e.stopPropagation()
      show(false)
    }
    window.addEventListener('keydown', dismiss, true)
    return () => window.removeEventListener('keydown', dismiss, true)
  }, [visible])
  function reveal() {
    search('')
    point(-1)
    show(true)
  }
  function update(text: string, group?: string) {
    if (detail) set({ ...plan, faultDetail: text, ...(group && { faultGroup: group }) })
    else {
      const next = groups.find((g) => g.name === text.trim())
      const clear = current && current !== text.trim() && !next?.details.some((d) => d.name === plan.faultDetail)
      set({ ...plan, faultGroup: text, ...(clear && { faultDetail: '' }) })
    }
  }
  function choose(option: Choice) {
    update(option.name, option.group)
    show(false)
  }
  return <div className="field plan-field" data-field={field}>
    <div className="plan-caption">
      <label htmlFor={id}>{label}</label>
      {!detail && manage && <IconButton icon={Settings2} name="故障分类管理" onClick={manage} disabled={disabled} />}
    </div>
    <div className="plan-fault">
      <input ref={input} id={id} role="combobox" aria-label={label} placeholder={placeholder}
        aria-autocomplete="list" autoComplete="off" aria-expanded={visible} aria-activedescendant={active}
        aria-controls={visible ? id + '-options' : undefined} disabled={disabled} maxLength={faultNameLimit}
        value={value} onClick={reveal} onFocus={reveal} onBlur={() => show(false)}
        onChange={(e) => {
          update(e.target.value)
          search(e.target.value.trim().toLowerCase())
          point(-1)
          show(true)
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            if (!visible) reveal()
            const last = (visible ? choices : options).length - 1
            point(e.key === 'ArrowDown' ? visible && cursor < last ? cursor + 1 : 0 :
              visible && cursor > 0 ? cursor - 1 : last)
          } else if (visible && e.key === 'Enter') {
            e.preventDefault()
            if (choices[cursor]) choose(choices[cursor])
            else show(false)
          }
        }} />
      {!!options.length && <button type="button" tabIndex={-1} disabled={disabled}
        aria-label={detail ? '选择故障小类' : '选择故障大类'} className="fault-arrow"
        onMouseDown={(e) => e.preventDefault()} onClick={() => {
          input.current?.focus()
          if (visible) show(false)
          else reveal()
        }}><ChevronDown size={16} /></button>}
      {visible && <div className="fault-options" id={id + '-options'} role="listbox" aria-label={label + '选项'}
        onMouseDown={(e) => e.preventDefault()}>
        <div className="truncate">{detail && current ? current : preset.name}</div>
        {choices.map((o, i) => <div key={o.id} id={id + '-' + o.id} role="option" data-active={cursor === i}
          aria-selected={value === o.name} onClick={() => choose(o)}>
          <span className="grow">{o.name}{o.group && !current && <small>{o.group}</small>}</span>
          {value === o.name && <Check size={15} />}
        </div>)}
      </div>}
    </div>
  </div>
}
