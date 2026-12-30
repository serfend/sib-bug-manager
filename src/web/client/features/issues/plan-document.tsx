import { useState, type ReactNode } from 'react'
import { BookOpen, CalendarDays, ChevronDown, Copy, Ellipsis, FileText, Layers3, ListChecks,
  PanelLeftClose, PanelLeftOpen, Pencil, Play, Plus, Snowflake, Tag, UserRound } from 'lucide-react'
import { versionsFor } from '../../../../shared/project-versions.mjs'
import { canWriteTests } from '../../../../shared/permissions.mjs'
import type { TestCase, TestPlan } from '../../../../shared/workspace-types'
import { useBrowse } from '../../core/journey'
import { libraryPage } from '../../core/navigation'
import { useApp } from '../../core/workspace'
import { IconButton, MenuItem, Popup } from '../../ui/controls'
import { SearchInput } from '../../ui/search-form'
import { caseMember, casePriority } from './case-runs'
import { freezeError } from './baseline-rules'
import './plan-document.css'

function PlannedCases({ plan, edit, editable }: {
  plan: TestPlan; edit: (item?: TestCase) => void; editable: boolean
}) {
  const { project, directory, visitPlan } = useApp()
  const [query, search] = useState('')
  const term = query.trim().toLowerCase()
  const items = plan.cases.filter((c) => !term || [c.code, c.title, c.module].join(' ').toLowerCase().includes(term))
  return <section aria-label="用例清单" className="doc-cases">
    <div className="doc-section-head">
      <h3>用例清单 <small>{plan.cases.length}</small></h3>
      <span className="grow" />
      {editable && <>
        {(project.libraryAccess ?? 'maintain') === 'maintain' &&
          <button className="btn" onClick={() => visitPlan({ project: project.id, plan: plan.id }, libraryPage)}>
            <BookOpen size={15} />从库选用
          </button>}
        <button className="btn" onClick={() => edit()}><Plus size={15} />添加用例</button>
      </>}
    </div>
    {plan.cases.length > 0 && <SearchInput className="doc-search" value={query} onChange={search}
      placeholder="搜索用例编号、标题或模块" />}
    {items.map((item) => <div className="doc-case" key={item.id}>
      <div className="doc-case-line">
        <div>
          <strong>{item.title}</strong>
          <small>{item.code}{item.source && ' · v' + item.source.version} · {item.module || '无模块'}</small>
        </div>
        <span>{caseMember(directory, item.assignee)}</span>
        <span className={'case-priority-' + (item.priority ?? 'none')}>{casePriority(item.priority)}</span>
        {editable && <IconButton name={'编辑用例 ' + item.code} icon={Pencil} onClick={() => edit(item)} />}
      </div>
      {item.source && <details>
        <summary><ChevronDown size={14} />测试步骤 · {item.source.steps.length}</summary>
        {item.source.precondition && <div>前置条件：{item.source.precondition}</div>}
        <ol>{item.source.steps.map((step, i) => <li key={i}>{step.description}
          <div>预期结果：{step.expected || '未填写'}</div></li>)}</ol>
        {item.source.notes && <div>备注：{item.source.notes}</div>}
      </details>}
    </div>)}
    {!items.length && <div className="empty"><ListChecks />{term ? '无匹配用例' : '暂无用例'}</div>}
  </section>
}

export function PlanDocument({ plans, plan, pick, tools, create, configure, freeze, edit }: {
  plans: TestPlan[]; plan: TestPlan; pick: (id: number) => void; tools: ReactNode; create: ReactNode
  configure: (mode: 'copy' | 'settings') => void; freeze: () => void; edit: (item?: TestCase) => void
}) {
  const { user, directory, project, visitPlan } = useApp()
  const editable = canWriteTests(user, project.id)
  const [query, search] = useBrowse('doc:query', '')
  const [collapsed, collapse] = useBrowse('doc:collapsed', false)
  const versions = versionsFor(project.versionCatalog).items
  const version = (p: TestPlan) => p.details?.targetVersion == null ? '' :
    versions[p.details.targetVersion]?.name ?? '版本不可用'
  const owner = (p: TestPlan) => caseMember(directory, p.details?.owner)
  const visible = plans.filter((p) => [p.name, p.details?.category, owner(p), version(p)]
    .join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  const { category, startDate, dueDate, body } = plan.details ?? {}
  const period = startDate && dueDate ? startDate + ' 至 ' + dueDate :
    startDate ? startDate + ' 开始' : dueDate ? dueDate + ' 截止' : '未设置'
  return <>
    <div className="heading plan-head doc-heading">
      <h1>测试计划</h1>
      <IconButton name={collapsed ? '展开计划目录' : '收起计划目录'} icon={collapsed ? PanelLeftOpen : PanelLeftClose}
        onClick={() => collapse(!collapsed)} />
      <span className="grow" />{tools}{create}
      <button className="btn primary" onClick={() => visitPlan({ project: project.id, plan: plan.id, reviewIds: [plan.id] })}>
        <Play size={15} />{editable ? '发起评审' : '查看评审'}
      </button>
    </div>
    <div className={'plan-documents' + (collapsed ? ' collapsed' : '')}>
      {!collapsed && <section className="doc-directory" aria-label="计划目录">
        <h3>计划目录 <small>{plans.length}</small></h3>
        <SearchInput className="doc-search" placeholder="搜索计划、负责人或版本" value={query} onChange={search} />
        <div className="doc-links">
          {visible.map(p => <button key={p.id} aria-current={p.id === plan.id ? 'page' : undefined}
            onClick={() => pick(p.id)} title={p.name}>
            <FileText size={16} />
            <span className="truncate">{p.name}</span>
            <small className="truncate">{p.details?.category ?? '普通测试'} · {owner(p)}</small>
          </button>)}
          {!visible.length && <div className="empty">未找到计划<button className="link" onClick={() => search('')}>清空搜索</button></div>}
        </div>
      </section>}
      <article className="plan-manuscript" aria-label="计划文档">
        <div className="doc-section-head doc-title">
          <div className="doc-name">
            <h2>{plan.name}</h2>
            <select aria-label="切换测试计划" value={plan.id} onChange={(e) => pick(+e.target.value)}>
              {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          {editable && <>
            <button className="btn" onClick={() => configure('settings')}><Pencil size={15} />编辑计划</button>
            <Popup name="计划操作" tip="计划操作" className="icon-btn" align="right" trigger={<Ellipsis size={18} />}>
              {(close) => <>
                <MenuItem onClick={() => { close(); configure('copy') }}><Copy size={16} />复制计划</MenuItem>
                {!freezeError(plan) && <MenuItem onClick={() => { close(); freeze() }}><Snowflake size={16} />冻结基线</MenuItem>}
              </>}
            </Popup>
          </>}
        </div>
        <dl className="doc-properties">
          <div><dt><UserRound size={15} />负责人</dt><dd>{owner(plan)}</dd></div>
          <div><dt><Layers3 size={15} />计划分类</dt><dd>{category ?? '普通测试'}</dd></div>
          <div><dt><Tag size={15} />目标版本</dt><dd>{version(plan) || '未绑定'}</dd></div>
          <div><dt><CalendarDays size={15} />计划周期</dt><dd>{period}</dd></div>
        </dl>
        <section className="doc-body">
          <h3>计划正文</h3>
          {body ? <p>{body}</p> : editable ?
            <button className="link" onClick={() => configure('settings')}><Pencil size={14} />撰写计划正文</button> :
            <small>暂无正文</small>}
        </section>
        <PlannedCases key={plan.id} plan={plan} edit={edit} editable={editable} />
      </article>
    </div>
  </>
}
