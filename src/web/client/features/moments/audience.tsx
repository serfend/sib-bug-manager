import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { Building2, ChevronRight, Earth, Eye, Folder, ListFilter, LockKeyhole, Search, UsersRound, X } from 'lucide-react'
import { audienceMembers, departmentPaths } from '../../../../shared/moment-audience.mjs'
import { projectTree } from '../../../../shared/project-tree.mjs'
import { useApp } from '../../core/workspace'
import { MenuItem, Modal, Popup } from '../../ui/controls'
import { Avatar, memberTitle } from '../../ui/people'
import { momentApi, type AudienceDirectory, type MomentScope, type MomentVisibility } from './api'
import './audience.css'

export const visibilityOptions = {
  default: { label: '部门及好友', icon: Building2, detail: '向上两级内的部门及下级、全部好友' },
  custom: { label: '部分可见', icon: ListFilter, detail: '自选联系人分组、好友或部门' },
  team: { label: '团队可见', icon: Earth, detail: '与我有共同项目的成员' },
  private: { label: '仅自己可见', icon: LockKeyhole, detail: '' },
}

export function useAudience() {
  const { user } = useApp()
  const [directory, set] = useState<AudienceDirectory>()
  const [error, report] = useState('')
  const [revision, reload] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    report('')
    momentApi(user.id).audience(controller.signal).then(data => {
      if (!controller.signal.aborted) set(data)
    }).catch(e => {
      if (!controller.signal.aborted) report(e.message)
    })
    return () => controller.abort()
  }, [user.id, revision])
  return { directory, error, refresh: () => { set(undefined); reload(n => n + 1) } }
}

export function AudienceOptions({ value, choose, close, disabled, compact }: {
  value: MomentVisibility; choose: (value: MomentVisibility) => void; close: () => void; disabled?: boolean; compact?: boolean
}) {
  return <div className={compact ? '' : 'moment-audiences'}>
    {(Object.keys(visibilityOptions) as MomentVisibility[]).map(key => {
      const { label, icon: Icon, detail } = visibilityOptions[key]
      return <MenuItem key={key} selected={value === key} disabled={disabled} onClick={() => { close(); choose(key) }}>
        <Icon size={16} /><span>{label}{!compact && detail && <small>{detail}</small>}</span>
        {key === 'custom' && value !== key && <ChevronRight size={14} />}
      </MenuItem>
    })}
  </div>
}

export function staleSelection(scope: MomentScope, data: AudienceDirectory) {
  return scope.visibility === 'custom' && (scope.friends?.some(id => !data.friends.includes(id)) ||
    scope.groups?.some(id => !data.groups.some(group => group.id === id && group.members.length)) ||
    scope.departments?.some(id => !data.departments.some(d => d.id === id)))
}

function selectionSummary(scope: MomentScope, data: AudienceDirectory, projects: { id: number; name: string }[]) {
  const groups = data.groups.filter(g => scope.groups?.includes(g.id))
  const names = groups.slice(0, 2).map(group => {
    if (!data.groups.some(g => g.id !== group.id && g.name === group.name)) return group.name
    const project = projects.find(p => p.id === group.project)
    return group.name + '（' + (project?.name ?? '项目 #' + group.project) + '）'
  })
  return [
    names.length && names.join('、') + (groups.length > 2 ? '等 ' + groups.length + ' 个分组' : ''),
    scope.friends?.length && scope.friends.length + ' 位好友',
    scope.departments?.length && scope.departments.length + ' 个部门',
  ].filter(Boolean).join('、')
}

function Pending({ source }: { source: ReturnType<typeof useAudience> }) {
  return <div className="audience-note" role="status">{source.error ? <>
    {source.error}<button className="link" onClick={source.refresh}>重试</button>
  </> : '正在确认可见范围…'}</div>
}

function Preview({ data, ids }: { data: AudienceDirectory; ids: Set<number> }) {
  const { directory } = useApp()
  return <Popup name="查看范围内成员" className="audience-preview" wide={264}
    trigger={<>{ids.size} 人可见<ChevronRight size={13} /></>}>
    {() => {
      const names = new Map(data.departments.map(d => [d.id, d.name]))
      return <div className="audience-people">
        <div className="menu-label">范围内成员 · {ids.size} 人</div>
        {directory.filter(member => ids.has(member.id)).map(member => <div key={member.id}>
          <Avatar member={member} size={26} title="" />
          <span className="grow truncate" title={memberTitle(member)}>{memberTitle(member)}</span>
          <small className="truncate">{names.get(data.assignments[member.id]) ?? '未分配部门'}</small>
        </div>)}
      </div>
    }}
  </Popup>
}

export function AudienceNote({ scope, source, edit }: {
  scope: MomentScope; source: ReturnType<typeof useAudience>; edit: () => void
}) {
  const { user, projects } = useApp()
  const { directory } = source
  const preset = scope.visibility === 'default'
  if (!preset && scope.visibility !== 'custom') return null
  if (!directory) return <Pending source={source} />
  const root = directory.departments.find(d => d.id === directory.root)?.name
  const ids = audienceMembers(directory, scope, user.id)
  return <div className="audience-note">
    <Eye size={15} />
    <span className="grow">{staleSelection(scope, directory) ? '部分分组、好友或部门已失效，请重新选择' : <>
      {preset ? (root ? root + '及其下级部门、全部好友' : '未分配部门，仅包含好友') :
        selectionSummary(scope, directory, projects)}
      <strong> · {ids.size ? <Preview data={directory} ids={ids} /> : '当前仅自己可见'}</strong>
    </>}</span>
    <button className="link" onClick={edit}>{preset ? '自选' : '修改'}</button>
  </div>
}

type PickerProps = { scope: MomentScope; close: () => void; save: (scope: MomentScope) => void; disabled?: boolean }

export function AudiencePicker(props: PickerProps) {
  const source = useAudience()
  return createPortal(source.directory ? <Selection {...props} data={source.directory} /> :
    <Modal title="选择可见范围" close={props.close}><Pending source={source} /></Modal>, document.body)
}

function Selection({ scope, data, close, save, disabled }: PickerProps & { data: AudienceDirectory }) {
  const { user, directory, projects } = useApp()
  const [query, search] = useState('')
  const [onlyMe, setOnlyMe] = useState(false)
  const [chosenGroups, setGroups] = useState(() => data.groups.filter(g => g.members.length && scope.groups?.includes(g.id)).map(g => g.id))
  const [chosenFriends, pick] = useState(() => data.friends.filter(id => scope.friends?.includes(id)))
  const [chosenDepartments, select] = useState(() => data.departments.filter(d => scope.departments?.includes(d.id)).map(d => d.id))
  const groups = onlyMe ? [] : chosenGroups
  const friends = onlyMe ? [] : chosenFriends
  const departments = onlyMe ? [] : chosenDepartments
  const people = new Map(directory.map(m => [m.id, m]))
  const names = new Map(data.departments.map(d => [d.id, d.name]))
  const projectNames = new Map(projects.map(p => [p.id, p.name]))
  const projectName = (id: number) => projectNames.get(id) ?? '项目 #' + id
  const term = query.trim().toLowerCase()
  const matches = (name: string) => name.toLowerCase().includes(term)
  const selected = { visibility: 'custom' as const, friends, departments, groups }
  const ids = audienceMembers(data, selected, user.id)
  const friendName = (id: number) => people.get(id)?.name ?? '前成员'
  const shown = data.friends.filter(id => matches(friendName(id)) || matches(people.get(id)?.login ?? ''))
  const shownGroups = data.groups.filter(g => matches(g.name) || matches(projectName(g.project)))
  const tree = projectTree(data.departments)
  const inherited = new Set<number>()
  for (const { project: d } of tree) {
    if (d.parentId && (departments.includes(d.parentId) || inherited.has(d.parentId))) inherited.add(d.id)
  }
  const rows = tree.filter(({ project }) => matches(project.name))
  const counts = useMemo(() => {
    const path = departmentPaths(data)
    const totals = new Map<number, number>()
    for (const member of Object.keys(data.assignments).map(Number)) {
      if (member !== user.id) for (const id of path(member)) totals.set(id, (totals.get(id) ?? 0) + 1)
    }
    return totals
  }, [data, user.id])
  function toggleGroup(id: string) {
    setGroups(groups.includes(id) ? groups.filter(value => value !== id) : [...groups, id])
  }
  function toggle(id: number, type: 'friend' | 'department') {
    const list = type === 'friend' ? friends : departments
    const update = type === 'friend' ? pick : select
    update(list.includes(id) ? list.filter(value => value !== id) : [...list, id])
  }
  const chips = [
    ...data.groups.filter(g => groups.includes(g.id)).map(g => ({
      id: g.id, type: 'group' as const, name: g.name, project: projectName(g.project),
    })),
    ...friends.map(id => ({ id, type: 'friend' as const, name: friendName(id) })),
    ...departments.map(id => ({ id, type: 'department' as const, name: names.get(id)! }))]
  return <Modal title="选择可见范围" close={() => !disabled && close()} footer={<>
    <span className="grow audience-total" role="status">
      {onlyMe ? <><LockKeyhole size={16} />仅自己可见</> :
        <><Eye size={16} />{ids.size ? <Preview data={data} ids={ids} /> : '0 人可见'}</>}
    </span>
    <button className="btn" disabled={disabled} onClick={close}>取消</button>
    <button className="btn primary" disabled={disabled || (!onlyMe && !ids.size)}
      onClick={() => save(onlyMe ? { visibility: 'private' } : selected)}>确定</button>
  </>}>
    <div className="audience-picker">
      <div className="audience-toolbar">
        <label className="audience-search"><Search size={16} />
          <input type="search" aria-label="搜索分组、好友或部门" placeholder="搜索分组、好友或部门" value={query}
            disabled={onlyMe} onChange={e => search(e.target.value)} />
        </label>
        <label className="audience-private">
          <input type="checkbox" checked={onlyMe} disabled={disabled} onChange={e => setOnlyMe(e.target.checked)} />
          仅自己可见
        </label>
      </div>
      {!onlyMe && staleSelection(scope, data) && <small role="status">已移除失效的分组、好友或部门，请重新确认范围。</small>}
      <fieldset className="audience-columns" disabled={onlyMe}>
        <section>
          <div className="audience-heading"><Folder size={16} />联系人分组 <small>{data.groups.length}</small></div>
          <div className="audience-list audience-groups">
            {shownGroups.map(({ id, name, project, members }) => <label key={id}>
              <input type="checkbox" checked={groups.includes(id)} aria-label={name + ' · ' + projectName(project)}
                disabled={!members.length || (groups.length >= 100 && !groups.includes(id))} onChange={() => toggleGroup(id)} />
              <span className="grow">
                <span className="truncate" title={name}>{name}</span>
                <small className="truncate" title={projectName(project)}>{projectName(project)}</small>
              </span>
              <small>{members.length} 人</small>
            </label>)}
            {!shownGroups.length && <small>{term ? '没有匹配的分组' : '即时沟通中暂无分组'}</small>}
          </div>
        </section>
        <section>
          <div className="audience-heading"><UsersRound size={16} />好友 <small>{data.friends.length}</small>
            {!!shown.length && <button className="link" onClick={() => pick(shown.every(id => friends.includes(id)) ?
              friends.filter(id => !shown.includes(id)) : [...new Set([...friends, ...shown])])}>
              {shown.every(id => friends.includes(id)) ? '取消全选' : '全选'}
            </button>}
          </div>
          <div className="audience-list">
            {shown.map(id => <label key={id}>
              <input type="checkbox" checked={friends.includes(id)} onChange={() => toggle(id, 'friend')} aria-label={friendName(id)} />
              <Avatar member={people.get(id)} size={28} title="" />
              <span className="truncate" title={friendName(id)}>{friendName(id)}</span>
              {people.get(id)?.login && <small className="truncate" title={people.get(id)?.login}>{people.get(id)?.login}</small>}
            </label>)}
            {!shown.length && <small>{term ? '没有匹配的好友' : '暂无好友'}</small>}
          </div>
        </section>
        <section>
          <div className="audience-heading"><Building2 size={16} />部门 <small>含下级部门</small></div>
          <div className="audience-list">
            {rows.map(({ project: d, depth }) => <label key={d.id} style={{ paddingLeft: 10 + (term ? 0 : Math.min(depth, 4) * 14) }}>
              <input type="checkbox" checked={departments.includes(d.id) || inherited.has(d.id)} aria-label={d.name}
                disabled={inherited.has(d.id) || (!counts.has(d.id) && !departments.includes(d.id))}
                onChange={() => toggle(d.id, 'department')} />
              <span className="truncate grow" title={d.name}>{d.name}</span>
              <small>{inherited.has(d.id) ? '已包含' : (counts.get(d.id) ?? 0) + ' 人'}</small>
            </label>)}
            {!rows.length && <small>{term ? '没有匹配的部门' : '暂无部门'}</small>}
          </div>
        </section>
      </fieldset>
      {!onlyMe && <div className="audience-heading">已选 {chips.length} 项
        {!!chips.length && <button className="link" onClick={() => { pick([]); select([]); setGroups([]) }}>清空</button>}
      </div>}
      {!!chips.length && <div className="audience-chips">
        {chips.map(chip => <button key={chip.type + chip.id} aria-label={'移除' + chip.name}
          title={chip.type === 'group' ? chip.name + ' · ' + chip.project : chip.name}
          onClick={() => chip.type === 'group' ? toggleGroup(chip.id) : toggle(chip.id, chip.type)}>
          {chip.type === 'department' && <Building2 size={13} />}{chip.type === 'group' && <Folder size={13} />}
          <span className="truncate">{chip.name}</span><X size={13} />
        </button>)}
      </div>}
    </div>
  </Modal>
}
