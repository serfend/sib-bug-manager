import { useDirectoryQuery } from './chat-view'
import { MessageCircle, UserRoundSearch } from 'lucide-react'
import { useApp } from '../../core/workspace'
import { IconButton } from '../../ui/controls'
import { SearchForm } from '../../ui/search-form'
import { matchMember } from './contact-tree'
import { useDirectChat } from './member-actions'
import { FriendActionButton, useFriends } from './friend-actions'
import { PersonInfo, SearchField } from './people'
import './friends.css'

const sections = { incoming: '新的好友', accepted: '我的好友', outgoing: '已发出申请', other: '添加好友' }

export function Friends({ active, direct, refresh }: {
  active: Set<number>; direct?: (id: number) => Promise<void>; refresh: () => void
}) {
  const { user, members } = useApp()
  const { start, opening } = useDirectChat(direct)
  const { links, profiles, viewProfile } = useFriends()
  const [query, search] = useDirectoryQuery('friends')
  const term = query.trim().toLowerCase()
  const people = members.filter(m => m.id !== user.id && active.has(m.id) && matchMember(m, term, profiles[m.id]) &&
    (direct || links.has(m.id)))
  return <>
    <SearchForm className="chat-filters compact" label="好友筛选" onReset={() => search('')} onRefresh={refresh}>
      <SearchField label="搜索好友或项目成员" placeholder="姓名、账号或备注" value={query} change={search} />
    </SearchForm>
    <div className="chat-inbox-list friend-list">
      {Object.entries(sections).map(([key, title]) => {
        const list = people.filter(m => (links.get(m.id)?.state ?? 'other') === key)
        if (!list.length) return null
        return <section key={key} aria-label={title} data-status={key}>
          <h3>{title}<small>{list.length}</small></h3>
          {list.map(m => <div className="friend-row" key={m.id}>
            <button className="grow" aria-label={'查看' + (profiles[m.id]?.remark || m.name) + '的主页'}
              title="查看个人主页" onClick={() => viewProfile(m.id)}>
              <PersonInfo member={m} hint={key === 'outgoing' ? '等待对方确认' : undefined} />
            </button>
            {direct && <IconButton icon={MessageCircle} name={'与' + (profiles[m.id]?.remark || m.name) + '私聊'}
              disabled={!!opening} onClick={() => start(m.id)} />}
            <FriendActionButton row member={m} />
          </div>)}
        </section>
      })}
      {!people.length && <div className="empty" role="status"><UserRoundSearch />
        {term ? '没有匹配的成员' : '暂无可显示的成员'}
      </div>}
    </div>
  </>
}
