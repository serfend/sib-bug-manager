import { useRef, useState } from 'react'
import {
  ArrowLeft, Check, ChevronDown, ChevronRight, Columns2, GitMerge, Kanban,
  ListChecks, ListTree, LockKeyhole, Milestone, RefreshCw,
} from 'lucide-react'
import { acceptanceState, statesFor, transitionsFor, workflowPath } from '../../../shared/workspace.mjs'
import type { WorkflowKey } from '../../../shared/workspace-types'
import { Status } from './issue-fields'
import './workflow-field.css'

export const workflowNames = { legacy: '标准五态', scrum: 'Scrum', kanban: 'Kanban', waterfall: '瀑布', hybrid: '混合' }
const keys = Object.keys(workflowNames) as WorkflowKey[]
const guides = {
  legacy: {
    icon: ListChecks, scenario: '日常维修',
    description: '单机故障和生产异常修复后直接交给测试验证，无需跟踪发布版本。',
    examples: ['接插件松动', '装配偏差', '参数配置错误'],
    branch: '验证不通过可退回处理中，关闭后复发可回到待处理。',
  },
  scrum: {
    icon: RefreshCw, scenario: '版本迭代',
    description: '按迭代安排软件、固件和算法修复，跟踪版本发布与回归验收。',
    examples: ['固件升级失败', '应用闪退', '算法计算偏差'],
    branch: '已发布不代表验收通过，回归失败可重新打开。',
  },
  kanban: {
    icon: Kanban, scenario: '持续交付',
    description: '售后和运维问题随到随处理，修复后逐项验收发布。',
    examples: ['现场连接中断', '远程配置异常', '补丁安装失败'],
    branch: '已发布即验收完成，没有单独的关闭状态。故障复发可重新打开。',
  },
  waterfall: {
    icon: Milestone, scenario: '分阶段整改',
    description: '按设计变更、样机整改和可靠性测试分阶段跟踪硬件问题。',
    examples: ['电源纹波超标', '结构干涉', '高低温测试异常'],
    branch: '等待样机时可挂起，发布整改方案后仍需验收关闭。',
  },
  hybrid: {
    icon: GitMerge, scenario: '跨部门协作',
    description: '在同一张故障总表中跟踪软硬件联调、生产和售后问题。',
    examples: ['偶发重启', '软硬件联调异常', '批量质量问题'],
    branch: '软件修复可随版本发布后验收，现场维修可直接验收关闭。',
  },
}

export function WorkflowNotice() {
  return <span className="workflow-notice"><LockKeyhole size={13} />创建后工作流不可更改</span>
}

export function ProfileField({ value, select, disabled }: {
  value: 'gsx' | undefined; select: (value?: 'gsx') => void; disabled: boolean
}) {
  return <label className="field">缺陷表单
    <select aria-label="缺陷表单" disabled={disabled} value={value ?? ''}
      onChange={(e) => select(e.target.value === 'gsx' ? 'gsx' : undefined)}>
      <option value="">标准 · 四档优先级</option>
      <option value="gsx">GSX · 五档优先级</option>
    </select>
  </label>
}

export function WorkflowField({ value, select, disabled }: {
  value: WorkflowKey; select: (key: WorkflowKey) => void; disabled: boolean
}) {
  return <label className="field">缺陷工作流
    <select aria-label="缺陷工作流" disabled={disabled} value={value}
      onChange={(e) => select(e.target.value as WorkflowKey)}>
      {keys.map((key) =>
        <option value={key} key={key}>{workflowNames[key]} · {statesFor(key).length} 个状态</option>)}
    </select>
  </label>
}

export function WorkflowFields({ value, select, profile, selectProfile, disabled, readOnly = false }: {
  value: WorkflowKey; select: (key: WorkflowKey) => void
  profile?: 'gsx'; selectProfile: (value?: 'gsx') => void
  disabled: boolean; readOnly?: boolean
}) {
  const [comparing, compare] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)
  function choose(key: WorkflowKey) {
    select(key)
    compare(false)
  }
  return <div className="workflow-fields">
    <div className="workflow-options">
      <WorkflowField value={value} select={choose} disabled={disabled || readOnly} />
      <ProfileField value={profile} select={selectProfile} disabled={disabled || readOnly} />
    </div>
    <div className="workflow-panel">
      {!readOnly && <button type="button" ref={toggle} className="workflow-toggle" aria-expanded={comparing}
        disabled={disabled} onClick={() => compare(!comparing)}>
        {comparing ? <><ArrowLeft size={15} />返回预览</> : <><Columns2 size={15} />对比工作流</>}
      </button>}
      {comparing ? <WorkflowComparison value={value} disabled={disabled} choose={(key) => {
        choose(key)
        toggle.current?.focus()
      }} /> : <WorkflowRules value={value} />}
    </div>
  </div>
}

function WorkflowComparison({ value, choose, disabled }: {
  value: WorkflowKey; choose: (key: WorkflowKey) => void; disabled: boolean
}) {
  return <div className="workflow-comparison">
    <strong className="workflow-heading">工作流对比</strong>
    <div className="workflow-columns" aria-hidden="true"><span>工作流</span><span>适用场景与故障</span><span>验收态</span></div>
    {keys.map((key) => {
      const { icon: Icon, scenario, examples } = guides[key]
      const states = statesFor(key)
      return <button type="button" key={key} className="workflow-choice" disabled={disabled}
        aria-pressed={key === value} onClick={() => choose(key)}>
        <span><Icon size={17} />{workflowNames[key]}<small>{states.length} 态</small></span>
        <span>{scenario}<small>{examples.join('、')}</small></span>
        <Status workflow={key} value={acceptanceState} />
        {key === value ? <Check size={17} /> : <ChevronRight size={16} />}
      </button>
    })}
    <div className="workflow-note">Scrum、瀑布和混合的状态与流转规则相同，适用场景不同。</div>
  </div>
}

function TypicalPath({ value }: { value: WorkflowKey }) {
  return <ol className="workflow-path" aria-label="典型流程">
    {workflowPath(value).map((state) => <li key={state}><Status workflow={value} value={state} /></li>)}
  </ol>
}

export function WorkflowRules({ value }: { value: WorkflowKey }) {
  const states = statesFor(value)
  const transitions = transitionsFor(value)
  const { scenario, icon: Icon, description, examples, branch } = guides[value]
  return <div className="workflow-guide">
    <div aria-live="polite" aria-atomic="true">
      <strong className="workflow-heading"><Icon size={18} />{workflowNames[value]} · {scenario}</strong>
      <div className="workflow-description">{description}</div>
    </div>
    <div className="workflow-examples"><b>适用故障</b>{examples.map((item) => <span key={item}>{item}</span>)}</div>
    <div className="workflow-path-label"><b>典型流程</b><small>验收前需提交验证方案</small></div>
    <TypicalPath value={value} />
    <div className="workflow-note">{branch}</div>
    <div className="workflow-pause">挂起后默认在第 7、15、31 天各提醒一次，可调整或关闭。</div>
    <details className="workflow-rules" onToggle={({ currentTarget }) => {
      if (currentTarget.open) currentTarget.scrollIntoView({ block: 'nearest' })
    }}>
      <summary><ListTree size={15} />{transitions.flat().length} 条流转 · 验收态：{states[acceptanceState]}<ChevronDown size={15} /></summary>
      <div className="workflow-description">验收前须至少提交一版验证方案。实际可执行的操作取决于缺陷权限。</div>
      <div className="workflow-rule-head"><span>当前状态</span><span>可转至</span></div>
      <dl>{states.map((state, i) => <div key={state}>
        <dt><Status value={i} workflow={value} /></dt>
        <dd>{transitions[i].map((id) => states[id]).join('、')}</dd>
      </div>)}</dl>
    </details>
  </div>
}
