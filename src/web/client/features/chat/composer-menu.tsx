import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Bug, Image, Link2, PanelsTopLeft, Paperclip, Search, Smile } from 'lucide-react'
import type { EditorView } from 'prosemirror-view'
import { closeHistory } from 'prosemirror-history'
import { cardLabels } from '../../../../shared/chat-content.mjs'
import { issueKey } from '../../../../shared/workspace.mjs'
import { useApp } from '../../core/workspace'
import { IconButton, MenuItem } from '../../ui/controls'
import { Status } from '../../ui/issue-fields'
import type { Outgoing } from './chat-model'
import { PageMenu } from './page-card'
import { AssistButton } from './assist'
import { cardIcons, CardMenu } from './share-card'
import './composer-menu.css'

const faces = [
  0x1f600, 0x1f604, 0x1f606, 0x1f602, 0x1f605, 0x1f914, 0x1f609, 0x1f60e,
  0x1f60a, 0x1f60d, 0x1f973, 0x1f607, 0x1f62e, 0x1f62d, 0x1f923, 0x1f644,
  0x1f44d, 0x1f44f, 0x1f44c, 0x1f44b, 0x1f64f, 0x1f4aa, 0x1f91d, 0x1f64c,
  0x1f389, 0x1f680, 0x1f4af, 0x1f525, 0x1f4a1, 0x1f440, 0x2705, 0x2615,
]

export function IssueMenu({ select }: { select: (id: number) => void }) {
  const { issues } = useApp()
  const [search, setSearch] = useState('')
  const [limit, setLimit] = useState(50)
  const results = useMemo(() => {
    const query = search.trim().toLowerCase().replace(/^#/, '')
    if (!query) return issues
    return issues.filter((item) => (issueKey(item.id) + ' ' + item.title).toLowerCase().includes(query))
  }, [issues, search])
  return <>
    <div className="member-tools">
      <label className="member-search">
        <Search size={15} />
        <input type="search" aria-label="搜索缺陷" placeholder="搜索缺陷编号或标题" value={search}
          onChange={(e) => { setSearch(e.target.value); setLimit(50) }}
          onKeyDown={(e) => {
            if (!e.nativeEvent.isComposing && e.key === 'Enter' && results[0]) {
              e.preventDefault()
              select(results[0].id)
            }
          }} />
      </label>
    </div>
    <div className="member-options">
      {results.slice(0, limit).map((issue) => (
        <MenuItem key={issue.id} onClick={() => select(issue.id)}>
          <span className="dim">{issueKey(issue.id)}</span>
          <span className="truncate grow" title={issue.title}>{issue.title}</span>
          <Status value={issue.state} workflow={issue.workflow} />
        </MenuItem>
      ))}
      {results.length > limit && <MenuItem onClick={() => setLimit(limit + 50)}>更多缺陷</MenuItem>}
      {!results.length && <div className="menu-label">{issues.length ? '没有匹配的缺陷' : '暂无可关联的缺陷'}</div>}
    </div>
  </>
}

export function FaceMenu({ choose }: { choose: (text: string) => void }) {
  return <div className="thread-faces">{faces.map(code =>
    <button key={code} onClick={() => choose(String.fromCodePoint(code))}>{String.fromCodePoint(code)}</button>
  )}</div>
}

function LinkMenu({ view, close }: { view: EditorView; close: () => void }) {
  const { doc, selection: { from, to } } = view.state
  const selection = doc.textBetween(from, to, '', '\uFFFC')
  const mixed = selection.includes('\uFFFC') || selection.includes('\n')
  const selected = mixed ? '' : selection.trim()
  const urlSelected = /^https?:\/\//i.test(selected)
  const [address, setAddress] = useState(urlSelected ? selected : '')
  const [label, setLabel] = useState(urlSelected ? '' : selected)
  const [error, report] = useState('')
  function insert() {
    const raw = address.trim()
    let url
    try { url = new URL(raw) } catch { /* Show the same error for malformed and unsupported URLs. */ }
    if (!url || !/^https?:\/\//i.test(raw) || /\s/.test(raw) || url.username || url.password) {
      report('请输入有效的 http:// 或 https:// 链接')
      return
    }
    const title = label.trim().replace(/[\\[\]*_~<>\x60]/g, '\\$&')
    const href = url.href.replace(/\(/g, '%28').replace(/\)/g, '%29')
    const text = title ? '[' + title + '](' + href + ')' : '<' + href + '>'
    // A mixed selection can contain file nodes. Append without deleting them.
    const tr = view.state.tr.insertText(text, mixed ? to : from, to)
    view.dispatch(closeHistory(tr).scrollIntoView())
    close()
    view.focus()
  }
  return <form className="composer-link" onSubmit={e => { e.preventDefault(); insert() }}>
    <label>链接地址<input inputMode="url" placeholder="https://" value={address}
      aria-invalid={!!error} onChange={e => { setAddress(e.target.value); report('') }} /></label>
    {error && <small role="alert">{error}</small>}
    <label>显示文字<input placeholder="选填" value={label} onChange={e => setLabel(e.target.value)} /></label>
    <button className="btn primary" disabled={!address.trim()}><Link2 size={15} />插入链接</button>
  </form>
}

const tools = {
  friend: [cardLabels.friend, cardIcons.friend],
  group: [cardLabels.group, cardIcons.group],
  contact: [cardLabels.contact, cardIcons.contact],
  image: ['图片', Image],
  file: ['附件', Paperclip],
  link: ['链接', Link2],
  issue: ['关联缺陷', Bug],
  page: ['分享界面', PanelsTopLeft],
  face: ['表情', Smile],
} as const
type Tool = keyof typeof tools

export function ComposerMenu({ view, draft, stage, openFiles, insert, close }: {
  view: EditorView; draft: Outgoing; stage: (value: Partial<Outgoing>) => void
  openFiles: (images: boolean) => void; insert: (text: string) => void; close: () => void
}) {
  const { chatPages } = useApp()
  const [panel, change] = useState<Tool>()
  const root = useRef<HTMLDivElement>(null)
  const previous = useRef<Tool | undefined>(undefined)
  useLayoutEffect(() => {
    const target = panel ? root.current?.querySelector<HTMLElement>('input, .thread-faces button')
      : root.current?.querySelector<HTMLElement>('[data-tool="' + previous.current + '"]')
    target?.focus({ preventScroll: true })
    previous.current = panel
  }, [panel])
  function choose(value: Partial<Outgoing>) {
    close()
    stage(value)
    view.focus()
  }
  function show(tool: Tool) {
    if (tool === 'image' || tool === 'file') {
      close()
      openFiles(tool === 'image')
    } else change(tool)
  }
  return <div className="composer-menu" ref={root}>
    {!panel ? <div className="composer-grid">
      {(Object.keys(tools) as Tool[]).map(key => {
        const [label, Icon] = tools[key]
        return <button key={key} type="button" data-tool={key} disabled={key === 'page' && !chatPages.length}
          onClick={() => show(key)}>
          <span><Icon size={21} /></span>{label}
        </button>
      })}
      <AssistButton close={close} />
    </div> : <>
      <div className="composer-back">
        <IconButton name="返回更多功能" icon={ArrowLeft} onClick={() => change(undefined)} />
        <strong>{tools[panel][0]}</strong>
      </div>
      {(panel === 'friend' || panel === 'group' || panel === 'contact') &&
        <CardMenu key={panel} kind={panel} selected={draft.card} choose={card => choose({ card })}
          contacts={() => change('contact')} />}
      {panel === 'issue' && <IssueMenu select={issue => choose({ issue })} />}
      {panel === 'page' && <PageMenu selected={draft.page} choose={page => choose({ page })} />}
      {panel === 'link' && <LinkMenu view={view} close={close} />}
      {panel === 'face' && <FaceMenu choose={text => { close(); insert(text) }} />}
    </>}
  </div>
}
