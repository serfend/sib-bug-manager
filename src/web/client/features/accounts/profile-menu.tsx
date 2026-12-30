import { useMemo, useState, type ReactNode } from 'react'
import {
  Activity, ArrowRight, BriefcaseBusiness, Camera, ChevronRight, FolderKanban, House,
  History, IdCard, KeyRound, ListTodo, Mail, MonitorSmartphone, ShieldAlert, ShieldCheck,
  SlidersHorizontal, Sparkles, UserRound, type LucideIcon,
} from 'lucide-react'
import { myWork, pages, personal, personalFilters, profileSections, type ProfileSection } from '../../core/navigation'
import { useApp, type Issue, type Project } from '../../core/workspace'
import { useMotionLabel } from '../../ui/motion'
import { AvatarEditor } from './avatar-editor'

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
      aria-current={section === key ? 'page' : undefined} onClick={() => openSection(key)}>
      <Icon size={16} />{profileSections[key]}
    </button>)}
  </div>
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

function Shortcut({ icon: Icon, label, value, onClick }: {
  icon: LucideIcon; label: string; value?: ReactNode; onClick: () => void
}) {
  return <button className="profile-shortcut" onClick={onClick}>
    <Icon size={17} />{label}<small className="truncate">{value}</small><ChevronRight size={15} />
  </button>
}

export function ProfileMenu({ projects, pinned, openSection, show }: Navigation & {
  projects: number; pinned: boolean; show: (name: string) => void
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
