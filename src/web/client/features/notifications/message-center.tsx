import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useBrowse } from '../../core/journey'
import { AtSign, BellRing, CheckCheck, Inbox, MailCheck, Search, X } from 'lucide-react'
import { issueKey } from '../../../../shared/workspace.mjs'
import { relative, stamp } from '../../core/time'
import { useApp, type Activity, type Issue } from '../../core/workspace'
import { IconButton, Modal, SelectionGroup } from '../../ui/controls'
import { Avatar } from '../../ui/people'
import { SearchForm } from '../../ui/search-form'
import { DesktopSettings } from './desktop'

export type Message = { issue: Issue; historyIndex: number; event: Activity; mentioned: boolean }

const filters = [
  { name: '全部', icon: Inbox, empty: '暂无消息' },
  { name: '未读', icon: MailCheck, empty: '暂无未读消息' },
  { name: '提及我', icon: AtSign, empty: '暂无提及我的评论' },
] as const

export function MessageCenter({
  title,
  close,
  messages,
  isUnread,
}: {
  title: string
  close: () => void
  messages: Message[]
  isUnread: (event: Activity) => boolean
}) {
  const { directory, projects, change, open } = useApp()
  const [filter, setFilter] = useBrowse<(typeof filters)[number]>('filter', filters[0])
  const [search, setSearch] = useBrowse('search', '')
  const [position] = useBrowse('position', { top: 0 })
  const input = useRef<HTMLInputElement>(null)
  const [marking, setMarking] = useState(false)

  // Keep initial focus on Close instead of opening the keyboard when browsing messages.
  useLayoutEffect(() => {
    const drawer = input.current?.closest('[role="dialog"]')
    const body = drawer?.querySelector('.dialog-body')
    if (body) body.scrollTop = position.top
    drawer?.querySelector<HTMLButtonElement>(':scope > header > button')?.focus()
  }, [])

  const rows = useMemo(() => {
    const senders = new Map(directory.map((member) => [member.id, member]))
    const projectNames = new Map(projects.map((project) => [project.id, project.name]))
    return messages.map(({ issue, historyIndex, event, mentioned }) => {
      const sender = senders.get(event.user)
      return {
        issue,
        historyIndex,
        event,
        mentioned,
        sender,
        author: event.wake ? '系统提醒' : sender?.name || '团队成员',
        action: event.action || '评论了缺陷',
        project: projectNames.get(issue.project) || '项目 #' + issue.project,
      }
    })
  }, [messages, directory, projects])
  const unread = rows.filter(({ event }) => isUnread(event))
  const scope =
    filter.name === '未读'
      ? unread
      : filter.name === '提及我'
        ? rows.filter(({ mentioned }) => mentioned)
        : rows
  const q = search.trim().toLowerCase()
  const key = /^(?:sib-|#)(\d+)$/.exec(q)
  const visible = !q
    ? scope
    : scope.filter(({ issue, event, author, action, project }) => {
        if (key) return issue.id === Number(key[1])
        return [issueKey(issue.id), issue.title, event.text, action, author, project].some((text) =>
          text?.toLowerCase().includes(q),
        )
      })

  async function markAllRead() {
    if (marking || !unread.length) return
    // Messages are newest first across all projects.
    const through = unread[0].event.time
    setMarking(true)
    try {
      await change({ kind: 'seen', through }, '已将 ' + unread.length + ' 条消息标为已读')
    } finally {
      setMarking(false)
    }
  }

  return (
    <Modal drawer title={title} close={close}>
      <DesktopSettings />
      <SearchForm className="message-head compact" label="消息筛选"
        onReset={() => { setSearch(''); setFilter(filters[0]) }}>
        <div className="search">
          <Search size={17} />
          <input
            ref={input}
            type="search"
            aria-label="搜索消息"
            title="搜索缺陷编号、标题、评论、动作、发送者或项目名"
            placeholder="搜索消息或缺陷编号"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {search && (
            <IconButton
              name="清空搜索"
              icon={X}
              onClick={() => {
                setSearch('')
                input.current?.focus()
              }}
            />
          )}
        </div>
        <SelectionGroup aria-label="消息筛选">
          {filters.map((option) => (
            <button
              key={option.name}
              className={filter === option ? 'selected' : ''}
              aria-pressed={filter === option}
              onClick={() => setFilter(option)}
            >
              {option.name === '未读' ? '未读 ' + unread.length + ' 条' : option.name}
            </button>
          ))}
        </SelectionGroup>
        <button
          className="link"
          disabled={marking || !unread.length}
          aria-busy={marking}
          onClick={markAllRead}
        >
          <CheckCheck size={16} />
          {marking ? '标记中…' : '全部已读'}
        </button>
      </SearchForm>
      {!visible.length && (
        <div className="empty" role="status">
          {q ? <Search /> : <filter.icon />}
          {q ? '没有匹配的消息' : filter.empty}
        </div>
      )}
      {visible.map(({ issue, historyIndex, event, sender, author, action, project }) => (
        <button className="message" key={issue.id + ':' + historyIndex} onClick={(e) => {
          position.top = e.currentTarget.closest('.dialog-body')?.scrollTop ?? 0
          open(issue.id)
        }}>
          {event.wake ? <BellRing size={25} color="var(--blue)" /> : <Avatar member={sender} size={32} />}
          <span>
            <strong>{author}</strong> {action}
            <small title={stamp(event.time)}>{relative(event.time)}</small>
            <p>
              <span className="message-project">{project}</span>
              {issueKey(issue.id)} · {issue.title}
            </p>
            {event.text && <p>{event.text}</p>}
          </span>
          {isUnread(event) && <i role="img" aria-label="未读" />}
        </button>
      ))}
    </Modal>
  )
}
