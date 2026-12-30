import { acceptanceState, statesFor, transitionsFor } from '../../../shared/workspace.mjs'
import type { WorkflowKey } from '../../../shared/workspace-types'
import './workflow-field.css'

const names = { legacy: '标准四态', scrum: 'Scrum', kanban: 'Kanban', waterfall: '瀑布', hybrid: '混合' }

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
      {Object.entries(names).map(([key, label]) =>
        <option value={key} key={key}>{label} · {statesFor(key as WorkflowKey).length} 个状态</option>)}
    </select>
  </label>
}

export function WorkflowRules({ value }: { value: WorkflowKey }) {
  const states = statesFor(value)
  const transitions = transitionsFor(value)
  return <details className="workflow-rules">
    <summary>{names[value]} · {transitions.flat().length} 条流转 · 验收态：{states[acceptanceState]}</summary>
    <p>确认验收前，须至少提交一版验证方案。</p>
    <dl>{states.map((state, i) => <div key={state}>
      <dt>{state}</dt>
      <dd>{transitions[i].map((id) => states[id]).join('、')}</dd>
    </div>)}</dl>
  </details>
}
