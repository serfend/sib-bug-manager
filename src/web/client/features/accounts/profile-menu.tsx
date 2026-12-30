import { useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  Activity, Aperture, ArrowRight, Bell, BriefcaseBusiness, Camera, ChevronRight, FolderKanban, House,
  History, IdCard, Keyboard, KeyRound, ListTodo, Mail, MessagesSquare, MonitorSmartphone, Plus, ShieldAlert, ShieldCheck,
  SlidersHorizontal, Sparkles, UserRound, type LucideIcon,
} from 'lucide-react'
import { hasAccess } from '../../../../shared/permissions.mjs'
import { myWork, pages, personal, personalFilters, profilePage, profileSections, type ProfileSection } from '../../core/navigation'
import { useApp, type Issue, type Project } from '../../core/workspace'
import { useMotionLabel } from '../../ui/motion'
import { Avatar } from '../../ui/people'
import { AvatarEditor } from './avatar-editor'
import './profile-summary.css'

type Navigation = { openSection: (section: ProfileSection, shortcut?: string) => void }
const groups = [
  { section: 'business', icon: BriefcaseBusiness },
  { section: 'settings', icon: SlidersHorizontal },
  { section: 'account', icon: UserRound },
  { section: 'login', icon: ShieldCheck },
] as const

export function ProfileNavigation({ section, openSection }: Navigation & { section: ProfileSection }) {
  return <div className="profile-nav" role="navigation" aria-label="个人菜单">
    {groups.map(({ section: key, icon: Icon }) => <button key={key}
      aria-current={section === key ? 'page' : section === 'shortcuts' && key === 'settings' ? 'location' : undefined}
      onClick={() => openSection(key)}>
      <Icon size={16} />{profileSections[key]}
    </button>)}
  </div>
}

export function useProfileProjects() {
  const { user, projects } = useApp()
  return useMemo(() => new Map(projects.filter((p) => hasAccess(user, p.id)).map((p) => [p.id, p])), [user, projects])
}

export function ProfileCounts({ rows, visible, openSection }: Navigation & {
  rows: Issue[]; visible: Map<number, Project>
}) {
  const { user } = useApp()
  const counts = useMemo(() => {
    const issues = rows.filter((issue) => visible.has(issue.project))
    return personalFilters(user.id).map((matches) => issues.filter(matches).length)
  }, [rows, visible, user.id])
  return <div className="profile-counts">
    {personal.map((label, index) => <button key={label} onClick={() => openSection('business', label)}>
      <strong>{counts[index]}</strong><span>{label}</span>
    </button>)}
  </div>
}

export function ProfileSummary({ rows, online, unread, work, create, openSection, show, close }: Navigation & {
  rows: Issue[]; online: boolean; unread: number; work?: string; create: boolean
  show: (name: string) => void; close: () => void
}) {
  const { user, project, go } = useApp()
  const visible = useProfileProjects()
  const role = user.roleName ?? user.role
  const connection = online ? '已连接' : '连接中断'
  useEffect(() => {
    // The popup is portalled outside the sliding sidebar.
    const narrow = matchMedia('(max-width: 920px)')
    narrow.addEventListener('change', close)
    window.addEventListener('popstate', close)
    return () => {
      narrow.removeEventListener('change', close)
      window.removeEventListener('popstate', close)
    }
  }, [close])
  function section(key: ProfileSection, shortcut?: string) {
    close()
    openSection(key, shortcut)
  }
  return <div className="profile-summary">
    <button className="summary-home" aria-label={profilePage} aria-description={user.name + '，' + role + '，' + connection}
      onClick={() => { close(); go(profilePage) }}>
      <span className="profile">
        <Avatar member={user} size={44} />
        <i data-online={online} title={connection} />
      </span>
      <span className="grow">
        <strong className="truncate" title={user.name}>{user.name}</strong>
        <small className="truncate" title={user.login || role}>{user.login && user.login + ' · '}{role}</small>
      </span>
      <span>{profilePage}<ArrowRight size={15} /></span>
    </button>
    <ProfileCounts rows={rows} visible={visible} openSection={section} />
    <div className="summary-actions" role="group" aria-label="快捷操作">
      <h3>快捷操作</h3>
      {work && <Shortcut icon={ListTodo} label={work} onClick={() => { close(); go(myWork) }} />}
      <Shortcut icon={FolderKanban} label="我的项目" value={visible.size} onClick={() => section('business', 'projects')} />
      {create && <Shortcut icon={Plus} label="新建缺陷" value={<span title={project.name}>{project.name}</span>}
        onClick={() => { close(); show('新建缺陷') }} />}
      <Shortcut icon={Bell} label="消息中心" value={unread > 0 &&
        <span className="summary-unread" title={unread + ' 条未读消息'}>{unread > 99 ? '99+' : unread}</span>}
        onClick={() => { close(); show('消息中心') }} />
    </div>
    <div className="summary-account">
      <button onClick={() => section('account')}><UserRound size={15} />用户资料</button>
      <button onClick={() => section('settings')}><SlidersHorizontal size={15} />偏好设置</button>
      <button onClick={() => section('login', 'history')}><History size={15} />登录记录</button>
    </div>
  </div>
}

function Shortcut({ icon: Icon, label, value, onClick }: {
  icon: LucideIcon; label: string; value?: ReactNode; onClick: () => void
}) {
  return <button className="profile-shortcut" onClick={onClick}>
    <Icon size={17} /><span className="truncate" title={label}>{label}</span>
    <small className="truncate">{value}</small><ChevronRight size={15} />
  </button>
}

export function ProfileMenu({ projects, pinned, floatingChat, openSection, show }: Navigation & {
  projects: number; pinned: boolean; floatingChat?: boolean; show: (name: string) => void
}) {
  const { user, go } = useApp()
  const [avatarOpen, showAvatar] = useState(false)
  const motion = useMotionLabel()
  const items = {
    business: <>
      <Shortcut icon={Activity} label="缺陷动态" onClick={() => openSection('business')} />
      <Shortcut icon={FolderKanban} label="我的项目" value={projects} onClick={() => openSection('business', 'projects')} />
      <Shortcut icon={ListTodo} label={myWork} onClick={() => go(myWork)} />
    </>,
    settings: <>
      <Shortcut icon={House} label="默认首页" value={pinned ? myWork : pages[1]} onClick={() => openSection('settings', 'home')} />
      <Shortcut icon={Sparkles} label="界面动效" value={motion} onClick={() => openSection('settings', 'motion')} />
      <Shortcut icon={Keyboard} label="快捷键" onClick={() => openSection('shortcuts')} />
      {floatingChat !== undefined && <Shortcut icon={MessagesSquare} label="即时沟通" value={floatingChat ? '常驻悬浮窗' : '页面模式'}
        onClick={() => openSection('settings', 'chat')} />}
      <Shortcut icon={Aperture} label="朋友圈" value="可见时间" onClick={() => openSection('settings', 'moments')} />
      <Shortcut icon={Mail} label="邮件提醒" onClick={() => show('邮件提醒')} />
    </>,
    account: <>
      <Shortcut icon={IdCard} label="用户资料" onClick={() => openSection('account')} />
      <Shortcut icon={Camera} label="更换头像" onClick={() => showAvatar(true)} />
      <Shortcut icon={KeyRound} label="修改密码" onClick={() => show('修改密码')} />
    </>,
    login: <>
      <Shortcut icon={MonitorSmartphone} label="已登录设备" onClick={() => openSection('login', 'devices')} />
      <Shortcut icon={History} label="登录记录" onClick={() => openSection('login', 'history')} />
      <Shortcut icon={ShieldAlert} label="失败记录" onClick={() => openSection('login', 'failed')} />
    </>,
  }
  return <div className="profile-menu" role="navigation" aria-label="个人菜单">
    {groups.map(({ section, icon: Icon }) => <div className="profile-group" key={section} data-section={section}>
      <h2><button onClick={() => openSection(section)}>
        <span><Icon size={23} /></span>{profileSections[section]}<ArrowRight size={19} />
      </button></h2>
      {items[section]}
    </div>)}
    {avatarOpen && <AvatarEditor member={user} close={() => showAvatar(false)} />}
  </div>
}
