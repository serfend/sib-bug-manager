import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Building2, ChevronDown, ChevronRight, Folder } from 'lucide-react'
import type { ContactChange, ContactDirectory, ContactGroup, ContactProfile } from '../../../../shared/chat-types'
import { useFriends } from './friend-actions'
import { projectTree } from '../../../../shared/project-tree.mjs'
import { useApp, type Member } from '../../core/workspace'
import { chatApi } from './chat-api'
import './contact-tree.css'

export function useContacts(open: boolean) {
  const { user, project, members } = useApp()
  const api = useMemo(() => chatApi(project.id, user.id), [project.id, user.id])
  const [state, setState] = useState<{ api: typeof api; data?: ContactDirectory; error?: string }>({ api })
  const [revision, reload] = useState(0)
  const refresh = () => reload(n => n + 1)
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    api.contacts(controller.signal).then(data => {
      if (controller.signal.aborted) return
      setState(old => old.api === api && old.data && old.data.rev > data.rev ? old : { api, data })
    }).catch(error => {
      if (!controller.signal.aborted) setState({ api, error: error.message })
    })
    return () => controller.abort()
  }, [open, api, revision, members])
  async function change(rev: number, update: ContactChange) {
    try {
      const book = await api.changeContacts(rev, update)
      setState(old => old.api === api && old.data && old.data.rev < book.rev ?
        { api, data: { ...old.data, ...book } } : old)
    } catch (error) {
      if ((error as { status?: number }).status === 409) refresh()
      throw error
    }
  }
  return { data: state.api === api ? state.data : undefined, error: state.api === api ? state.error : undefined, refresh, change }
}

export function matchMember(member: Member, term: string, profile?: ContactProfile) {
  return member.name.toLowerCase().includes(term) || member.login?.toLowerCase().includes(term) ||
    (member.roleName ?? member.role).toLowerCase().includes(term) ||
    !!profile && (profile.remark.toLowerCase().includes(term) || profile.phone.includes(term))
}

type Branch = {
  key: string; name: string; people: Member[]; children: Branch[]; group?: ContactGroup
}

function branches(directory: ContactDirectory, people: Member[], org: boolean) {
  const roots: Branch[] = []
  const unassigned = (list: Member[]) => {
    if (list.length) roots.push({ key: 'other', name: org ? '未分配部门' : '未分组', people: list, children: [] })
  }
  if (!org) {
    const assigned = new Set<number>()
    for (const group of directory.groups) {
      const ids = new Set(group.members)
      for (const id of ids) assigned.add(id)
      roots.push({ key: group.id, group, name: group.name, people: people.filter(m => ids.has(m.id)), children: [] })
    }
    unassigned(people.filter(m => !assigned.has(m.id)))
    return roots
  }
  const byId = new Map<number, Branch>()
  for (const { project: item } of projectTree(directory.departments)) {
    const branch: Branch = { key: String(item.id), name: item.name, people: [], children: [] }
    byId.set(item.id, branch)
    const parent = byId.get(item.parentId ?? 0)
    if (parent) parent.children.push(branch)
    else roots.push(branch)
  }
  const other: Member[] = []
  for (const person of people) (byId.get(directory.assignments[person.id])?.people ?? other).push(person)
  unassigned(other)
  return roots
}

type Props = {
  directory: ReturnType<typeof useContacts>
  org: boolean
  people: Member[]
  term: string
  render: (people: Member[]) => ReactNode
  actions?: (people: Member[], name: string, group?: ContactGroup) => ReactNode
}

export function ContactTree({ directory, org, people, term, render, actions }: Props) {
  const { profiles } = useFriends()
  const { data, error, refresh } = directory
  const [collapsed, setCollapsed] = useState<string[]>([])
  if (!data) return <div className="empty" role="status">
    {error ? <>{error}<button className="link" onClick={refresh}>重试</button></> : '正在加载联系人…'}
  </div>
  const Icon = org ? Building2 : Folder
  function section(branch: Branch, depth: number, search: string): { people: Member[]; node: ReactNode } {
    const { key, name, group } = branch
    const filter = name.toLowerCase().includes(search) ? '' : search
    const children = branch.children.map(child => section(child, depth + 1, filter))
    const direct = branch.people.filter(m => matchMember(m, filter, profiles[m.id]))
    const list = [...direct, ...children.flatMap(child => child.people)]
    if (!list.length && (filter || !group)) return { people: [], node: null }
    const open = !!term || !collapsed.includes(key)
    const toggle = () => setCollapsed(open ? [...collapsed, key] : collapsed.filter(k => k !== key))
    return { people: list, node: <div className="chat-branch" key={key} data-indent={depth > 0 && depth <= 3}>
      <div className="chat-branch-heading">
        <button aria-expanded={open} onClick={toggle} disabled={!!term} title={name}>
          {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          <Icon size={16} /><span className="truncate">{name}</span><small>{list.length}</small>
        </button>
        {actions?.(list, name, group)}
      </div>
      {open && <>
        {render(direct)}
        {children.map(child => child.node)}
        {!list.length && <div className="chat-branch-empty">暂无联系人</div>}
      </>}
    </div> }
  }
  const rows = branches(data, people, org).map(branch => section(branch, 0, term).node)
  return rows.some(Boolean) ? rows : <div className="empty" role="status">
    {term ? '没有匹配的联系人' : '暂无其他项目成员'}
  </div>
}
