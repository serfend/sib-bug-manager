import { useState } from 'react'
import { CheckCheck, Inbox, MailCheck } from 'lucide-react'
import { issueKey } from '../../../../shared/workspace.mjs'
import { relative, stamp } from '../../core/time'
import { useApp, type Activity, type Issue } from '../../core/workspace'
import { Modal } from '../../ui/controls'
import { Avatar } from '../../ui/people'
import { DesktopSettings } from './desktop'

export type Message = { issue: Issue; event: Activity }

export function MessageCenter({
  title,
  close,
  messages,
  seen,
}: {
  title: string
  close: () => void
  messages: Message[]
  seen: number
}) {
  const { directory, projects, change, open } = useApp()
  const [unreadOnly, setUnreadOnly] = useState(false)
  const [marking, setMarking] = useState(false)
  const senders = new Map(directory.map((member) => [member.id, member]))
  const projectNames = new Map(projects.map((project) => [project.id, project.name]))
  const unread = messages.filter(({ event }) => event.time > seen)
  const visible = unreadOnly ? unread : messages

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
      <div className="message-head">
        <div className="switcher" role="group" aria-label="消息筛选">
          <button
            className={!unreadOnly ? 'selected' : ''}
            aria-pressed={!unreadOnly}
            onClick={() => setUnreadOnly(false)}
          >
            全部
          </button>
          <button
            className={unreadOnly ? 'selected' : ''}
            aria-pressed={unreadOnly}
            onClick={() => setUnreadOnly(true)}
          >
            未读 {unread.length} 条
          </button>
        </div>
        <button
          className="link"
          disabled={marking || !unread.length}
          aria-busy={marking}
          onClick={markAllRead}
        >
          <CheckCheck size={16} />
          {marking ? '标记中…' : '全部已读'}
        </button>
      </div>
      {!visible.length && (
        <div className="empty" role="status">
          {unreadOnly ? <MailCheck /> : <Inbox />}
          {unreadOnly ? '暂无未读消息' : '暂无消息'}
        </div>
      )}
      {visible.map(({ issue, event }, j) => {
        const sender = senders.get(event.user)
        return (
          <button className="message" key={j} onClick={() => open(issue.id)}>
            <Avatar member={sender} size={32} />
            <span>
              <strong>{sender?.name || '团队成员'}</strong> {event.action || '评论了缺陷'}
              <small title={stamp(event.time)}>{relative(event.time)}</small>
              <p>
                <span className="message-project">
                  {projectNames.get(issue.project) || '项目 #' + issue.project}
                </span>
                {issueKey(issue.id)} · {issue.title}
              </p>
              {event.text && <p>{event.text}</p>}
            </span>
            {event.time > seen && <i role="img" aria-label="未读" />}
          </button>
        )
      })}
    </Modal>
  )
}
