import { useState, type ChangeEvent, type ReactNode } from 'react'
import { ClipboardCheck, ClipboardCopy, ScanSearch, SearchCheck, Undo2 } from 'lucide-react'
import { defectOptionsFor } from '../../../../shared/defect-fields.mjs'
import { discoveryStages, mainlineChoices, planFields } from '../../../../shared/verification-plan.mjs'
import { modules } from '../../../../shared/workspace.mjs'
import type { PlanFields } from '../../../../shared/workspace-types'
import type { Issue } from '../../core/workspace'
import { SelectionGroup } from '../../ui/controls'
import { PlanFault } from './plan-fault'
import { PlanEvidenceInput, type usePlanEvidence } from './plan-evidence'

type Field = (typeof planFields)[number]
const sections = {
  problem: { title: '问题记录', icon: ScanSearch },
  analysis: { title: '问题定位', icon: SearchCheck },
  verification: { title: '验证与结论', icon: ClipboardCheck },
}
const hints = {
  name: '例如：低电量下的启动异常复测',
  faultGroup: '例如：电源故障',
  faultDetail: '例如：低电压重启',
  description: '复现步骤：\n预期结果：\n实际结果：',
  cause: '记录相关部门的初步判断和依据',
  steps: '1. 准备验证环境和样品\n2. 按顺序记录操作和参数\n3. 记录关键观察点',
  expected: '明确通过标准，例如连续 10 次启动均成功',
  conclusion: '记录实测结果、偏差和最终判断',
}

function FillFromIssue({ issue, plan, disabled, set }: {
  issue: Issue
  plan: PlanFields
  disabled: boolean
  set: (plan: PlanFields) => void
}) {
  const [filled, remember] = useState<Partial<PlanFields>>({})
  const values: Partial<PlanFields> = {
    description: [issue.steps && '复现步骤：' + issue.steps, issue.description].filter(Boolean).join('\n'),
    cause: issue.cause,
    module: modules[issue.module],
    issueType: issue.category,
  }
  // Only undo values that still match the import, preserving edits made since.
  const keys = Object.keys(values) as (keyof PlanFields)[]
  const undo = keys.filter((key) => filled[key] && plan[key] === filled[key])
  const available = keys.filter((key) => values[key] && !plan[key]?.trim())
  function apply() {
    const changes = Object.fromEntries(available.map((key) => [key, values[key]]))
    set({ ...plan, ...changes })
    remember(changes)
  }
  function revert() {
    set({ ...plan, ...Object.fromEntries(undo.map((key) => [key, ''])) })
    remember({})
  }
  return undo.length ? (
    <div className="plan-import">
      <small role="status">已带入 {undo.length} 项</small>
      <button type="button" className="link" disabled={disabled} onClick={revert} aria-label="撤销带入">
        <Undo2 size={14} />撤销
      </button>
    </div>
  ) : (
    <button type="button" className="link" disabled={disabled || !available.length} onClick={apply}
      title="仅补充空白的描述、原因、模块及问题类型">
      <ClipboardCopy size={14} />带入缺陷信息
    </button>
  )
}

export function PlanInputs({ id, issue, plan, media, disabled, model, set, manageFaults }: {
  id: string
  issue: Issue
  plan: PlanFields
  media: ReturnType<typeof usePlanEvidence>
  disabled: boolean
  model: ReactNode
  manageFaults?: () => void
  set: (plan: PlanFields) => void
}) {
  const [touched, touch] = useState<Partial<Record<Field['key'], boolean>>>({})
  const choices = {
    module: modules,
    issueType: defectOptionsFor(issue.defectProfile).category ?? [],
    stage: discoveryStages,
  }
  function input(field: Field) {
    const { key, label, required, max, kind } = field
    const value = plan[key] ?? ''
    const update = (text: string) => set({ ...plan, [key]: text })
    const props = { id: id + key, 'aria-label': label, value, disabled }
    if (key === 'faultGroup' || key === 'faultDetail') return (
      <PlanFault key={key} id={id + key} field={key} label={label} placeholder={hints[key]}
        plan={plan} disabled={disabled} set={set} manage={manageFaults} />
    )
    if (kind === 'media') return (
      <PlanEvidenceInput key={key} label={label} max={max} media={media} />
    )
    if (kind === 'choice') return (
      <div className="field plan-field" key={key}>
        <div className="plan-caption">{label}</div>
        <SelectionGroup className="plan-choices" aria-label={label}>
          {mainlineChoices.map((text) => (
            <button key={text} type="button" aria-pressed={value === text} disabled={disabled}
              onClick={() => update(value === text ? '' : text)}>{text}</button>
          ))}
        </SelectionGroup>
      </div>
    )
    if (kind === 'select') {
      const options = choices[key]
      return (
        <label className="field plan-field" key={key}>
          <span className="plan-caption">{label}</span>
          <select {...props} data-empty={!value} onChange={(e) => update(e.target.value)}>
            <option value="">请选择</option>
            {value && !options.includes(value) && <option>{value}</option>}
            {options.map((item) => <option key={item}>{item}</option>)}
          </select>
        </label>
      )
    }
    const invalid = required && touched[key] && !value.trim()
    const textProps = {
      ...props, required, maxLength: max, placeholder: hints[key], 'aria-invalid': !!invalid,
      onBlur: () => required && touch({ ...touched, [key]: true }),
      onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => update(e.target.value),
    }
    return (
      <label key={key} className={'field plan-field' + (kind === 'multiline' ? ' plan-wide' : '')} data-field={key}>
        <span className="plan-caption">
          <span>{label}{required && <em aria-hidden="true"> *</em>}</span>
          {invalid ? <small className="plan-error">请填写{label}</small> :
            (kind === 'multiline' || required) && <small data-limit={value.length === max}>{value.length} / {max}</small>}
        </span>
        {kind === 'text' ? <input {...textProps} /> :
          <textarea {...textProps} rows={key === 'steps' ? 5 : key === 'cause' ? 2 : 3} />}
      </label>
    )
  }
  function section(group: keyof typeof sections) {
    const { icon: Icon, title } = sections[group]
    return (
      <section className="plan-input-group" aria-label={title}>
        <div className="plan-section-title">
          <h3><Icon size={17} />{title}</h3>
          {group === 'problem' && <FillFromIssue issue={issue} plan={plan} disabled={disabled} set={set} />}
        </div>
        {planFields.filter((field) => field.group === group).map(input)}
      </section>
    )
  }
  return (
    <>
      <div className="plan-basics">{input(planFields[0])}{model}</div>
      <div className="plan-columns">
        <div>{section('problem')}{section('analysis')}</div>
        {section('verification')}
      </div>
    </>
  )
}
