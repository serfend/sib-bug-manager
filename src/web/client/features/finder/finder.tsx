import { useId, useLayoutEffect, useMemo, useRef, type KeyboardEvent } from 'react'
import { useBrowse } from '../../core/journey'
import {
  Archive, BookOpen, Bug, ChevronLeft, ChevronRight, CircleX, ClipboardCheck, FolderKanban, ListChecks, RefreshCw,
  Search, SearchX,
} from 'lucide-react'
import type { JumpTarget } from '../../core/navigation'
import { relative, stamp } from '../../core/time'
import { type Issue, useApp } from '../../core/workspace'
import { IconButton, Modal } from '../../ui/controls'
import { SearchForm } from '../../ui/search-form'
import { reviewProgress } from '../issues/baseline-rules'
import { finderIndex, finderTypes, searchFinder, type FinderItem, type Kind } from './search.mjs'
import { useLibrarySearch } from './library-search'
import './finder.css'

const icons = { issue: Bug, project: FolderKanban, plan: ClipboardCheck, case: ListChecks, baseline: Archive, library: BookOpen }
const filters = ['all', 'issue', 'project', 'plan', 'case', 'baseline', 'library'] as const
const pageSize = 30

function highlight(text: string, pattern?: RegExp) {
  if (!pattern) return text
  return text.split(pattern).map((part, i) => i % 2 ? <mark key={i}>{part}</mark> : part)
}

function Result({ item, current, pattern }: { item: FinderItem; current: boolean; pattern?: RegExp }) {
  const { kind, title, code, detail, updated } = item
  const Icon = icons[kind]
  const status = kind === 'project' && current ? '当前项目' : item.status
  return <>
    <Icon size={18} aria-hidden="true" />
    <div className="finder-text">
      <div className="finder-line">
        {code && <span className="finder-code" title={code}>{highlight(code, pattern)}</span>}
        <strong className="truncate" title={title}>{highlight(title, pattern)}</strong>
      </div>
      <div className="finder-context">
        <span>{finderTypes[kind]}</span>
        {kind !== 'project' && <span title={item.projectName}>{highlight(item.projectName, pattern)}</span>}
        {detail && <span title={detail}>{highlight(detail, pattern)}</span>}
      </div>
    </div>
    <div className="finder-meta">
      {status && <span data-status={status}>{status}</span>}
      {updated > 0 && <time dateTime={new Date(updated).toISOString()} title={stamp(updated)}>{relative(updated)}</time>}
    </div>
  </>
}

export function Finder({ rows, jump, close }: {
  rows: Issue[]
  jump: (target: JumpTarget) => void
  close: () => void
}) {
  const { projects, project, user, directory, refresh } = useApp()
  const [query, setQuery] = useBrowse('query', '')
  const [filter, setFilter] = useBrowse<Kind | 'all'>('type', 'all')
  const [libraryPage, turnLibrary] = useBrowse('libraryPage', 1)
  const [selected, select] = useBrowse('active', '')
  const listId = useId()
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const composing = useRef(false)
  const index = useMemo(() => finderIndex({ projects, rows, user, directory }, reviewProgress),
    [projects, rows, user, directory])
  const libraryOnly = filter === 'library'
  const includeLibrary = libraryOnly || filter === 'all'
  const library = useLibrarySearch(includeLibrary ? query : '', libraryPage)
  const { matches, counts } = useMemo(() => searchFinder(
    library.items.length ? index.concat(library.items) : index, query, project.id, filter),
    [index, query, project.id, filter, library.items])
  const pattern = useMemo(() => {
    if (!query.trim()) return
    const words = query.trim().split(/\s+/).sort((a, b) => b.length - a.length)
    return new RegExp('(' + words.map((word) => word.replace(/[.*+?^{}$()|[\]\\]/g, '\\$&')).join('|') + ')', 'ig')
  }, [query])
  // Keep navigation attached to the same object if sync reorders the results.
  const active = selected ? Math.max(0, matches.findIndex((item) => item.key === selected)) : 0
  const total = matches.length
  const start = Math.floor(active / pageSize) * pageSize
  const end = Math.min(total, start + pageSize)

  useLayoutEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    // A soft keyboard can cover the fixed backdrop without changing 100dvh.
    const resize = () => {
      root.current?.style.setProperty('--finder-height', viewport.height + 'px')
      root.current?.style.setProperty('--finder-top', viewport.offsetTop + 'px')
    }
    resize()
    viewport.addEventListener('resize', resize)
    viewport.addEventListener('scroll', resize)
    return () => {
      viewport.removeEventListener('resize', resize)
      viewport.removeEventListener('scroll', resize)
    }
  }, [])

  useLayoutEffect(() => {
    list.current?.children[active - start]?.scrollIntoView({ block: 'nearest' })
  }, [active, start, query, filter])

  function search(value: string) {
    setQuery(value)
    turnLibrary(1)
    select('')
  }
  function choose(type: typeof filter, page = 1) {
    setFilter(type)
    turnLibrary(page)
    select('')
    input.current?.focus({ preventScroll: true })
  }
  function move(to: number) {
    select(matches[to].key)
    input.current?.focus({ preventScroll: true })
  }
  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
      event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || !total) return
    if (event.key === 'Enter') {
      event.preventDefault()
      if (!event.repeat) jump(matches[active].target)
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      move((active + (event.key === 'ArrowDown' ? 1 : -1) + total) % total)
    }
  }

  return <div className="finder" ref={root}>
    <Modal title="全局搜索" close={close}>
      <SearchForm className="finder-search" label="全局搜索筛选" loading={library.pending}
        onReset={() => { search(''); choose('all') }}
        onRefresh={() => { library.retry(); return refresh() }}>
        <div className="finder-input">
          <Search aria-hidden="true" size={18} />
          <input ref={input} role="combobox" aria-label="全局搜索" placeholder="搜索编号、名称或关键词"
            aria-expanded="true" aria-controls={listId} aria-autocomplete="list"
            aria-activedescendant={total ? listId + '-' + active : undefined}
            autoComplete="off" autoCapitalize="off" spellCheck={false} enterKeyHint="go" maxLength={160}
            value={query} onChange={(event) => search(event.currentTarget.value)} onKeyDown={onKeyDown}
            onCompositionStart={() => { composing.current = true }}
            onCompositionEnd={() => { composing.current = false }} />
          {query && <IconButton icon={CircleX} name="清空搜索" onClick={() => {
            search('')
            input.current?.focus()
          }} />}
        </div>
      </SearchForm>
      <div className="finder-types" role="group" aria-label="搜索类型">
        {filters.map((type) => {
          if (type === 'library' && !library.enabled && !libraryOnly) return null
          const label = type === 'all' ? '全部' : finderTypes[type]
          return <button key={type} type="button" aria-label={label} aria-pressed={filter === type}
            onClick={() => choose(type)}>
            {label.length === 4 && <span>测试</span>}{type === 'library' ? label : label.slice(-2)}
            {type === 'library' || type === 'all'
              ? includeLibrary && libraryPage === 1 && <small>{counts[type] ?? 0}{library.more ? '+' : ''}</small>
              : <small>{counts[type]}</small>}
          </button>
        })}
      </div>
      <div className="finder-summary">
        <span role="status">{libraryOnly ? '第 ' + libraryPage + ' 页' :
          <><span>{query.trim() ? '搜索结果' : '最近动态'} · </span>共 {total}{filter === 'all' && library.more ? '+' : ''} 项</>}
        </span>
        {library.error && <button className="link" onClick={library.retry}><RefreshCw size={13} />重试库检索</button>}
        {filter === 'all' && library.more &&
          <button className="link" onClick={() => choose('library')}>更多库用例</button>}
        {libraryOnly && (libraryPage > 1 || library.more) && <>
          <IconButton icon={ChevronLeft} name="上一页库用例" disabled={libraryPage === 1}
            onClick={() => choose('library', libraryPage - 1)} />
          <IconButton icon={ChevronRight} name="下一页库用例" disabled={!library.more}
            onClick={() => choose('library', libraryPage + 1)} />
        </>}
        {total > pageSize && <>
          <IconButton icon={ChevronLeft} name="上一页" disabled={!start} onClick={() => move(start - pageSize)} />
          <span>{start + 1}–{end}</span>
          <IconButton icon={ChevronRight} name="下一页" disabled={end === total} onClick={() => move(end)} />
        </>}
      </div>
      <div ref={list} className="finder-list" role="listbox" id={listId} aria-label="搜索结果">
        {matches.slice(start, end).map((item, i) =>
          <div role="option" key={item.key} id={listId + '-' + (start + i)} data-kind={item.kind}
            aria-selected={active === start + i} aria-setsize={total} aria-posinset={start + i + 1}
            onMouseDown={(event) => event.preventDefault()} onClick={() => { select(item.key); jump(item.target) }}>
            <Result item={item} current={item.project === project.id} pattern={pattern} />
          </div>)}
      </div>
      {!total && <div className="finder-empty">
        <SearchX size={26} aria-hidden="true" />
        {library.pending ? '正在检索用例库…' :
          library.error ? '暂时无法检索用例库' :
            query.trim() ? '没有匹配的结果' : '暂无内容'}
        {counts.all > 0 && <button className="link" type="button" onClick={() => choose('all')}>查看全部</button>}
      </div>}
    </Modal>
  </div>
}
