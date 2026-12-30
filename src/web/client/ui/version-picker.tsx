import { useLayoutEffect, useRef, useState } from 'react'
import { GitBranch, Search, SearchX } from 'lucide-react'
import { versionOrder, versionsFor } from '../../../shared/project-versions.mjs'
import { useApp } from '../core/workspace'
import { MenuItem } from './controls'
import './version-picker.css'

export function VersionText({ id }: { id: number }) {
  const item = versionsFor(useApp().project.versionCatalog).items[id]
  const text = item ? item.name + (item.archived ? '（已归档）' : '') : '版本不可用'
  return <span className="truncate" title={text}>{text}</span>
}

export function VersionMenu({ value, filter, choices, choose }: {
  value?: number; filter: boolean; choices?: number[]; choose: (id: number) => void
}) {
  const catalog = versionsFor(useApp().project.versionCatalog)
  const [query, search] = useState('')
  const list = useRef<HTMLDivElement>(null)
  const term = query.trim().toLowerCase()
  const matches = (choices ?? versionOrder(catalog)).filter((id) => {
    const entry = catalog.items[id]
    return entry && (filter || !entry.archived) && entry.name.toLowerCase().includes(term)
  })
  useLayoutEffect(() => {
    const menu = list.current
    if (!menu) return
    menu.scrollTop = 0
    if (!term) menu.querySelector('.selected')?.scrollIntoView({ block: 'nearest' })
  }, [term])

  return <>
    <label className="version-search">
      <Search size={16} />
      <input type="search" aria-label="搜索版本" placeholder="搜索版本" autoComplete="off" spellCheck={false}
        value={query} onChange={(e) => search(e.target.value)} onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || !['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key)) return
          e.preventDefault()
          const buttons = list.current?.querySelectorAll('button')
          if (!buttons?.length) return
          if (e.key === 'Enter') buttons[0].click()
          else buttons[e.key === 'ArrowUp' ? buttons.length - 1 : 0].focus()
        }} />
    </label>
    <div className="version-options" ref={list}>
      {filter && !term && <MenuItem selected={value === undefined} onClick={() => choose(-1)}>全部版本</MenuItem>}
      {matches.map((id) => {
        const { name, archived } = catalog.items[id]
        const start = name.toLowerCase().indexOf(term)
        return <MenuItem key={id} selected={id === value} onClick={() => choose(id)}>
          <GitBranch size={15} />
          <span>{!term ? name : <>{name.slice(0, start)}<mark>{name.slice(start, start + term.length)}</mark>
            {name.slice(start + term.length)}</>}</span>
          {(archived || id === catalog.defaultId) && <small aria-hidden>{archived ? '已归档' : '默认'}</small>}
        </MenuItem>
      })}
      {!matches.length && <div role="status" className="menu-label"><SearchX size={17} />没有匹配的版本</div>}
    </div>
  </>
}
