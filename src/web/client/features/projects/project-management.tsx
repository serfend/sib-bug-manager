import { Fragment, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUpRight, BetweenHorizontalEnd, ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown,
  Folder, FolderOpen, FolderPlus, FolderSearch, GitFork, Layers, ListTodo, ListTree, MapPin, MapPinCheck,
  Network, Pencil, Plus, Star,
} from 'lucide-react'
import { ProjectDialog } from '../../app/workspace-dialog'
import { useBrowse } from '../../core/journey'
import { useApp, type Issue, type Project } from '../../core/workspace'
import { IconButton, SelectionGroup } from '../../ui/controls'
import { SearchForm, SearchInput } from '../../ui/search-form'
import { workflowNames } from '../../ui/workflow-field'
import { hierarchy, pathTo, visibleBranches, type Branch, type TreeProps, type QuickAccess } from './hierarchy'
import { ModuleLinks, ProjectShortcuts, ProjectTasks, useArchitecture, type Explorer } from './architecture'
import { ProjectMap } from './project-map'
import './project-management.css'

function ProjectList({ branches, selected, collapsed, filtered, toggle, choose, quick, focusRequest }: TreeProps) {
  const list = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const panel = list.current!
    const row = panel.querySelector<HTMLElement>('[data-selected=true]')
    if (!row) return
    if (row.offsetTop < panel.scrollTop + 40 || row.offsetTop + row.offsetHeight > panel.scrollTop + panel.clientHeight)
      panel.scrollTop = row.offsetTop - panel.clientHeight / 2
  }, [selected, branches, focusRequest])
  return <div ref={list} className="pm-list" role="region" aria-label="项目层级列表">
    <div className="pm-list-head">
      <span>项目名称</span><span className="pm-upper">上级项目</span><span className="pm-flow">工作流</span>
      <span className="pm-people">{quick ? '未完成缺陷' : '成员'}</span><span>{quick ? '我的待办' : '未完成缺陷'}</span>
    </div>
    {branches.map(branch => {
      const { project, depth, children } = branch
      const folded = !filtered && collapsed.has(project.id)
      const count = quick?.tasks.get(project.id)?.length ?? 0
      const Icon = children.length && !folded ? FolderOpen : Folder
      return <div className="pm-list-row" key={project.id} data-tone={branch.tone} data-selected={selected === branch}>
        <div style={{ width: Math.min(depth * 20, 100) }} />
        {!filtered && !!children.length ? <IconButton icon={folded ? ChevronRight : ChevronDown}
          name={(folded ? '展开 ' : '收起 ') + project.name} aria-expanded={!folded} onClick={() => toggle(branch)} /> :
          <span className="pm-indent" />}
        {quick && <IconButton className="icon-btn pa-open" icon={ArrowUpRight} name={'进入 ' + project.name}
          onClick={() => quick.visit(project.id)} />}
        <button aria-pressed={selected === branch} aria-label={project.name} onClick={() => choose(branch)}>
          <span className="pm-name"><Icon size={17} /><span className="truncate" title={project.name}>{project.name}</span>
            {quick?.current === project.id && <MapPin className="pa-current" size={14} aria-label="当前项目" />}
            {quick?.pins.has(project.id) && <Star className="pa-star" size={13} aria-label="常用项目" />}
          </span>
          <span className="pm-upper truncate" title={branch.parent?.project.name}>{branch.parent?.project.name ?? (quick ? '无可见上级' : '顶级项目')}</span>
          <span className="pm-flow">{workflowNames[project.workflow ?? 'legacy']}</span>
          <span className="pm-people">{quick ? branch.open : branch.members}</span>
          {quick ? <span className="pa-work" data-active={!!count}>{count}</span> : <span>{branch.open}</span>}
        </button>
      </div>
    })}
  </div>
}

function Inspector({ selected, roots, choose, edit, visit, explorer, togglePin }: {
  selected: Branch; roots: Branch[]; choose: (branch: Branch) => void
  edit: (title: string) => void; visit: QuickAccess['visit']
  explorer?: QuickAccess & Explorer; togglePin: (id: number) => void
}) {
  const { project, parent, children, depth, members, open } = selected
  const pinned = explorer?.pins.has(project.id)
  const tasks = explorer?.tasks.get(project.id) ?? []
  const [choice, switchTab] = useBrowse<string>('projectRelations', '')
  const tab = choice || (tasks.length ? 'tasks' : children.length ? 'children' : explorer ? 'peers' : 'children')
  const peers = tab === 'peers'
  const siblings = (parent?.children ?? roots).filter(item => item !== selected)
  const peerTitle = explorer && !parent ? '其他分支' : '同级项目'
  const related = peers ? siblings : children
  const ancestors = pathTo(selected).slice(0, -1)
  return <section className="pm-inspector" aria-label="项目详情" data-tone={selected.tone}>
    <div className="pm-info">
      <div className="pm-title">
        <span><Layers size={22} /></span>
        <div className="grow">
          <h2>{project.name}</h2>
          <small>{depth || explorer ? '第 ' + (depth + 1) + ' 层' : '顶级项目'} · {workflowNames[project.workflow ?? 'legacy']} · {project.defectProfile ? 'GSX' : '标准表单'}</small>
        </div>
        {explorer ? <IconButton icon={Star} className="icon-btn pa-pin" aria-pressed={pinned}
          name={pinned ? '移出常用项目' : '设为常用项目'} onClick={() => togglePin(project.id)} /> :
          <IconButton icon={Pencil} name="编辑项目" onClick={() => edit('编辑项目')} />}
      </div>
      <div className="pm-stats">
        <span><b>{members}</b>项目成员</span>
        <span><b>{open}</b>{project.workflow === 'kanban' ? '未发布' : '未关闭'}缺陷</span>
        <span><b>{project.testPlans?.length ?? 0}</b>测试计划</span>
      </div>
      {!explorer && <div className="pm-parent">
        <strong>上级项目</strong>
        {(parent || roots.length > 1) &&
          <button className="link" onClick={() => edit('调整上级')}><BetweenHorizontalEnd size={14} />调整上级</button>}
      </div>}
      <div className="pm-path">
        {explorer && parent && <span>上级</span>}
        {!parent ? (explorer ? '无可见上级' : '无（顶级项目）') : ancestors.map((branch, index) =>
          <Fragment key={branch.project.id}>
            {!!index && <ChevronRight size={13} />}
            <button onClick={() => choose(branch)}>{branch.project.name}</button>
          </Fragment>)}
      </div>
      {explorer && <ModuleLinks selected={selected} visit={visit} menus={explorer.menus} />}
    </div>
    <SelectionGroup className="pm-related-tabs" aria-label="关联项目">
      {explorer && <button aria-pressed={tab === 'tasks'} onClick={() => switchTab('tasks')}>我的待办 <span>{tasks.length}</span></button>}
      <button aria-pressed={tab === 'children'} onClick={() => switchTab('children')}>{explorer ? '子项目' : '直属子项目'} <span>{children.length}</span></button>
      <button aria-pressed={peers} onClick={() => switchTab('peers')}>{peerTitle} <span>{siblings.length}</span></button>
    </SelectionGroup>
    <div className="pm-relatives" key={project.id + ':' + tab}>
      {explorer && tab === 'tasks' ? <ProjectTasks tasks={tasks} jump={explorer.jump} /> : <>
        {!related.length && <div className="pm-blank"><GitFork size={24} />暂无{peers ? peerTitle : '直属子项目'}</div>}
        {related.map(branch => <button key={branch.project.id} onClick={() => choose(branch)} data-tone={branch.tone}>
          <span className="pm-name grow"><Folder size={16} /><span className="truncate" title={branch.project.name}>{branch.project.name}</span></span>
          {!!branch.children.length && <small>{branch.children.length} 个子项目</small>}
          <ChevronRight size={14} />
        </button>)}
      </>}
    </div>
    <div className="pm-actions">
      {!explorer && <button className="btn" onClick={() => edit('新建子项目')}><FolderPlus size={16} />新建子项目</button>}
      <button className="btn primary" onClick={() => visit(project.id)}>进入项目<ArrowUpRight size={16} /></button>
    </div>
  </section>
}

type DirectoryProps = { rows: Issue[]; visit: QuickAccess['visit'] } & (
  | { browse: Explorer; changeFor?: never }
  | { browse?: never; changeFor: (project: Project) => ReturnType<typeof useApp>['change'] }
)

export default function ProjectManagement({ rows, changeFor, visit, browse }: DirectoryProps) {
  const { project, projects, directory } = useApp()
  const { pins, togglePin, tasks } = useArchitecture(!!browse, rows)
  const explorer = browse && { ...browse, current: project.id, visit, pins, tasks }
  const [mine, filterMine] = useBrowse('projectsWithTasks', false)
  const [focusRequest, refocus] = useState(0)
  const [list, showList] = useBrowse('projectList', () => matchMedia('(max-width: 760px)').matches)
  const [value, search] = useBrowse('projectSearch', '')
  const [collapsed, fold] = useBrowse('projectFolds', () => new Set<number>())
  const [id, select] = useBrowse('projectSelection', project.id)
  const [dialog, open] = useState<{ title: string; id: number; destination?: number | null }>()
  const query = value.trim().toLowerCase()
  const { byId, roots, levels, branches } = useMemo(() => hierarchy(projects, directory, rows), [projects, directory, rows])
  const matches = useMemo(() => {
    if (!query && !mine) return
    const words = query.split(/[\s/]+/).filter(Boolean)
    return branches.filter(branch => {
      if (mine && !tasks.has(branch.project.id)) return false
      if (words.length < 2) return branch.project.name.toLowerCase().includes(words[0] ?? '')
      const path = pathTo(branch).map(item => item.project.name.toLowerCase()).join('/')
      return words.every(word => path.includes(word))
    })
  }, [branches, query, mine, tasks])
  const visible = useMemo(() => visibleBranches(branches, collapsed, matches), [branches, collapsed, matches])
  const choices = matches ?? visible
  const selected = choices.find(item => item.project.id === id) ?? choices[0]
  const target = dialog && byId.get(dialog.id)?.project
  const folded = collapsed.size > 0
  function clearSearch() {
    search('')
    filterMine(false)
  }
  function choose(branch: Branch) {
    select(branch.project.id)
    if (matches && !matches.includes(branch)) clearSearch()
    const path = pathTo(branch).slice(0, -1)
    if (path.some(item => collapsed.has(item.project.id))) {
      const next = new Set(collapsed)
      for (const item of path) next.delete(item.project.id)
      fold(next)
    }
  }
  function toggle(branch: Branch) {
    const next = new Set(collapsed)
    if (!next.delete(branch.project.id)) {
      next.add(branch.project.id)
      if (selected && pathTo(selected).includes(branch)) select(branch.project.id)
    }
    fold(next)
  }
  function toggleAll() {
    if (!folded && selected) select(pathTo(selected)[0].project.id)
    fold(folded ? new Set() : new Set(branches.filter(item => item.children.length).map(item => item.project.id)))
  }
  const View = list ? ProjectList : ProjectMap
  return <section className={'pm-page' + (explorer ? ' pa-page' : '')}>
    <div className="heading">
      <h1>{explorer ? '项目架构' : '项目管理'}</h1>
      <div className="pm-summary">
        <span>{explorer ? '可见' : '共'} <b>{projects.length}</b> 个项目</span>
        <span><b>{roots.length}</b> {explorer ? '个分支' : '个顶级项目'}</span><span>最深 <b>{levels}</b> 层</span>
      </div>
      {explorer ? <button className="btn pa-locate" title={project.name} aria-label="定位当前项目" onClick={() => {
        clearSearch()
        choose(byId.get(project.id)!)
        refocus(previous => previous + 1)
      }}><MapPinCheck size={16} />当前项目<span className="truncate">{project.name}</span></button> :
        <button className="btn primary" onClick={() => open({ title: '新建项目', id: project.id })}><Plus size={17} />新建项目</button>}
    </div>
    {explorer && <ProjectShortcuts quick={explorer} byId={byId} recent={explorer.recent} />}
    <div className="pm-workspace">
      <div className="pm-browser">
        <div className="pm-bar">
          <SelectionGroup aria-label="项目视图">
            <button aria-pressed={!list} className={!list ? 'selected' : ''} onClick={() => showList(false)}><Network size={16} />关系图</button>
            <button aria-pressed={list} className={list ? 'selected' : ''} onClick={() => showList(true)}><ListTree size={16} />层级列表</button>
          </SelectionGroup>
          {explorer && <button className={'btn pa-mine' + (mine ? ' chosen' : '')}
            aria-pressed={mine} aria-label="仅看有我的待办的项目" title="仅看有我的待办的项目"
            onClick={() => filterMine(!mine)}><ListTodo size={16} /><span>有待办</span></button>}
          <SearchForm label="项目筛选" className="compact" onReset={clearSearch}>
            <SearchInput className="search" value={value} onChange={search} placeholder="搜索项目" aria-label="搜索项目"
              onKeyDown={event => {
                if (!explorer || event.nativeEvent.isComposing || !selected || !matches) return
                if (event.key === 'Enter') return visit(selected.project.id)
                if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
                event.preventDefault()
                const next = matches.indexOf(selected) + (event.key === 'ArrowDown' ? 1 : -1)
                choose(matches[(next + matches.length) % matches.length])
              }} />
          </SearchForm>
          <IconButton icon={folded ? ChevronsUpDown : ChevronsDownUp} name={folded ? '全部展开' : '全部收起'}
            disabled={!!matches || levels === 1} onClick={toggleAll} />
        </div>
        {selected ? <View branches={visible} selected={selected} collapsed={collapsed} filtered={!!matches} quick={explorer} focusRequest={focusRequest}
          move={changeFor ? (id, destination) => open({ title: '调整上级', id, destination }) : undefined}
          choose={choose} toggle={toggle} /> : <div className="empty">
          <FolderSearch />{mine && !query ? '暂无个人待办' : '没有匹配的项目'}<button className="link" onClick={clearSearch}>清空筛选</button>
        </div>}
      </div>
      {selected && <Inspector selected={selected} roots={roots} choose={choose} explorer={explorer} togglePin={togglePin}
        edit={title => open({ title, id: selected.project.id })} visit={visit} />}
    </div>
    {changeFor && dialog && target && <ProjectDialog title={dialog.title} project={target} destination={dialog.destination} change={changeFor(target)}
      close={() => open(undefined)} saved={saved => {
        select(saved)
        search('')
        fold(new Set())
      }} />}
  </section>
}
