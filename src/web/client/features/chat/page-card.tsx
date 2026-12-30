import { useState } from 'react'
import { ArrowUpRight, FolderKanban, LockKeyhole, PanelsTopLeft, Search } from 'lucide-react'
import { menuTitle, pageTitle } from '../../../../shared/menu-catalog.mjs'
import { useApp } from '../../core/workspace'
import { MenuItem } from '../../ui/controls'
import { menuIcon } from '../system/menu'
import './page-card.css'

export function PageCard({ page, preview }: { page: string; preview?: boolean }) {
  const { chatPages, project, go } = useApp()
  const entry = chatPages.find((item) => item.key === page)
  const title = entry ? menuTitle(entry) : pageTitle(page)
  const Icon = entry ? menuIcon(entry) : PanelsTopLeft
  const content = <>
    <span className="chat-page-symbol"><Icon size={22} /></span>
    <span className="grow">
      <strong className="truncate">{title}</strong>
      <small><FolderKanban size={13} /><span className="truncate">{project.name}</span>
        <span>·</span>{entry ? '项目界面' : '不可访问'}</small>
    </span>
    {!entry ? <LockKeyhole size={16} /> : !preview && <ArrowUpRight size={18} />}
  </>
  if (preview) return <div className="chat-page-card">{content}</div>
  return <button className="chat-page-card" disabled={!entry} aria-label={'打开界面：' + title}
    onClick={() => { if (entry) go(entry.key) }}>{content}</button>
}

export function PageMenu({ choose, selected }: { choose: (page: string) => void; selected?: string }) {
  const { chatPages } = useApp()
  const [query, search] = useState('')
  const pages = chatPages.filter((item) => (menuTitle(item) + item.key).includes(query.trim()))
  return <>
    <div className="member-tools">
      <label className="member-search">
        <Search size={15} />
        <input type="search" aria-label="搜索项目界面" placeholder="搜索项目界面" value={query}
          onChange={(e) => search(e.target.value)} onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && pages.length) {
              e.preventDefault()
              choose(pages[0].key)
            }
          }} />
      </label>
    </div>
    <div className="member-options">
      {pages.map((entry) => {
        const Icon = menuIcon(entry)
        return <MenuItem key={entry.key} selected={selected === entry.key} onClick={() => choose(entry.key)}>
          <Icon size={16} /><span className="grow truncate">{menuTitle(entry)}</span>
        </MenuItem>
      })}
      {!pages.length && <div className="menu-label">没有匹配的界面</div>}
    </div>
  </>
}
