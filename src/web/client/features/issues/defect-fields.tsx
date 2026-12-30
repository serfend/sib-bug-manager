import { useState } from 'react'
import { Plus, X } from 'lucide-react'
import {
  caseHistory, caseResults, dateError, defectKeys, defectLabels, defectLimit, defectOptionsFor, gsxFields,
  isDateField, isLongField, linkedTest, testLinkKey, testLinksOf,
} from '../../../../shared/defect-fields.mjs'
import { canWriteIssues } from '../../../../shared/permissions.mjs'
import type { DefectFields, DefectKey, TestLink, TestPlan } from '../../../../shared/workspace-types'
import { stamp } from '../../core/time'
import { useApp } from '../../core/workspace'
import { IconButton } from '../../ui/controls'
import { DepartmentInput } from '../../ui/department-picker'
import { MemberPicker } from '../../ui/member-picker'
import { Person } from '../../ui/people'
import { CaseHistory } from './case-runs'
import { gsxSuggestions } from './columns.mjs'
import { departmentOptions, type DepartmentSource } from './use-transfers'
import { linkableRuns, maxTestLinks } from './test-link-fields.mjs'
import './test-link-fields.css'

const gsxRequired: DefectKey[] = ['severity', 'frequency', 'category', 'foundVersion']
const textFields = ['department', 'affiliation'] as const

export function testCaption(plans: TestPlan[], link?: TestLink | null) {
  if (!link) return '未关联'
  const { plan, item } = linkedTest(plans, link)
  if (!plan || (link.caseId && !item)) return '测试关联已不可用'
  return plan.name + (item ? ' / ' + item.code + ' ' + item.title : '') +
    (link.run ? ' · 第 ' + link.run + ' 轮' : '')
}

function TestLinkFields({ plans, links, disabled, error, update }: {
  plans: TestPlan[]; links: TestLink[]; disabled: boolean; error: string; update: (links: TestLink[]) => void
}) {
  const [adding, add] = useState(false)
  // A blank selector is UI only: never submit a placeholder or dirty the draft for opening it.
  const rows = !links.length || (adding && links.length < maxTestLinks) ? [...links, undefined] : links
  function replace(index: number, link?: TestLink) {
    if (index === links.length) add(false)
    const next = links.slice()
    if (link) next[index] = link
    else next.splice(index, 1)
    update(next)
  }
  return <fieldset className="test-link-fields" disabled={disabled} aria-label="关联测试">
    <div className="test-link-rows">
      {rows.map((link, i) => {
        const { plan, item } = linkedTest(plans, link)
        const runs = item ? linkableRuns(item) : []
        const suffix = i ? ' ' + (i + 1) : ''
        return <div className="test-link-row" key={i}>
          <label className="field">测试计划{suffix}
            <select value={link?.planId ?? ''} autoFocus={adding && i === links.length}
              onChange={(e) => replace(i, e.target.value ? { planId: +e.target.value } : undefined)}>
              <option value="">未关联</option>
              {link && !plan && <option disabled value={link.planId}>计划不可用</option>}
              {plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <label className="field">关联用例{suffix}
            <select value={link?.caseId ?? ''} disabled={!plan}
              onChange={(e) => plan && replace(i, {
                planId: plan.id, ...(e.target.value && { caseId: +e.target.value }),
              })}>
              <option value="">未关联</option>
              {link?.caseId && !item && <option disabled value={link.caseId}>用例不可用</option>}
              {plan?.cases.map((c) => <option key={c.id} value={c.id}>{c.code} {c.title}</option>)}
            </select>
          </label>
          <label className="field">执行轮次{suffix}
            <select value={link?.run ?? ''} disabled={!runs.length && !link?.run}
              onChange={(e) => plan && item && replace(i, {
                planId: plan.id, caseId: item.id, ...(e.target.value && { run: +e.target.value }),
              })}>
              <option value="">未关联</option>
              {link?.run && !runs.some((r) => r.number === link.run) &&
                <option disabled value={link.run}>轮次不可用</option>}
              {runs.map(({ number, run }) => <option key={number} value={number}>
                第 {number} 轮 · {caseResults[run.result]} · {stamp(run.executed)}{run.legacy ? ' · 旧版摘要' : ''}
              </option>)}
            </select>
          </label>
          <IconButton name={'移除测试关联 ' + (i + 1)} icon={X} disabled={!link && !adding}
            onClick={() => replace(i)} />
        </div>
      })}
    </div>
    <div className="test-link-tools">
      <button type="button" className="link" disabled={adding || !links.length || links.length >= maxTestLinks}
        onClick={() => add(true)}><Plus size={15} />添加测试关联</button>
      <small>{links.length} / {maxTestLinks}</small>
    </div>
    {error && <div role="alert">{error}</div>}
  </fieldset>
}

export function DefectLongField({ name, value, disabled, patch }: {
  name: DefectKey; value: DefectFields; disabled: boolean; patch: (changes: DefectFields) => void
}) {
  return <label className="field sample-content">
    {defectLabels[name]}
    <textarea rows={3} disabled={disabled} aria-label={defectLabels[name]} maxLength={defectLimit(name)}
      value={value[name] ?? ''} onChange={(e) => patch({ [name]: e.target.value })} />
  </label>
}

export function DefectEditor({ value, disabled, linksDisabled, patch, linkError, inlineSteps, departments }: {
  value: DefectFields
  departments: DepartmentSource
  disabled: boolean
  linksDisabled: boolean
  patch: (changes: DefectFields) => void
  linkError: string
  inlineSteps?: boolean
}) {
  const { project, members, directory, issues } = useApp()
  const plans = project.testPlans ?? []
  const gsx = project.defectProfile === 'gsx'
  const options = defectOptionsFor(project.defectProfile)
  const people = members.filter((m) => canWriteIssues(m, project.id))
  const extra = gsx ? defectKeys.filter((k) => !gsxRequired.includes(k) && k !== 'fixedVersion') : defectKeys
  const [expanded, expand] = useState(false)
  const links = testLinksOf(value)
  const error = dateError(value)
  function field(key: DefectKey) {
    if (inlineSteps && key === 'steps') return null
    if (isLongField(key))
      return <DefectLongField key={key} name={key} value={value} disabled={disabled} patch={patch} />
    const choices = options[key]
    const required = gsx && gsxRequired.includes(key)
    const props = {
      value: value[key] ?? '', required, 'aria-label': defectLabels[key],
      onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
        patch({ [key]: e.target.value }),
    }
    return <label key={key} className="field">
      {defectLabels[key]}{required && <em aria-hidden="true"> *</em>}
      {choices ? (
        <select {...props}>
          <option value="">{required ? '请选择' : '未注明'}</option>
          {props.value && !choices.includes(props.value) && <option disabled>{props.value}</option>}
          {choices.map((text) => <option key={text}>{text}</option>)}
        </select>
      ) : <input type={isDateField(key) ? 'date' : 'text'} maxLength={defectLimit(key)} {...props} />}
    </label>
  }
  return (
    <>
      {gsx && <fieldset className="form-grid sample-fields gsx-fields" disabled={disabled}>
        <label className="field">{gsxFields.tester}<em aria-hidden="true"> *</em>
          <MemberPicker name={gsxFields.tester} disabled={disabled} value={value.tester ?? 0}
            options={[{ id: 0, name: '请选择' }, ...people]}
            unavailable={(directory.find((m) => m.id === value.tester)?.name ?? '成员 #' + value.tester) + '（不可选）'}
            onChange={(id) => patch({ tester: id || undefined })} />
        </label>
        {gsxRequired.map(field)}
        {field('fixedVersion')}
        <div className="field">{gsxFields.department}
          <DepartmentInput label={gsxFields.department} disabled={disabled} value={value.department ?? ''}
            maxLength={64} placeholder="选择或输入部门" onChange={department => patch({ department })}
            {...departmentOptions(departments, gsxSuggestions(issues, 'department'))} />
        </div>
        <label className="field">{gsxFields.affiliation}
          <input list="gsx-affiliation" value={value.affiliation ?? ''} maxLength={64} aria-label={gsxFields.affiliation}
            onChange={e => patch({ affiliation: e.target.value })} />
          <datalist id="gsx-affiliation">{gsxSuggestions(issues, 'affiliation').map(s => <option key={s} value={s} />)}</datalist>
        </label>
      </fieldset>}
      {(plans.length > 0 || links.length > 0) && <TestLinkFields plans={plans} links={links}
        disabled={linksDisabled} error={linkError} update={(testLinks) => patch({ testLinks })} />}
      <details className="defect-extra" open={expanded || !!error} onToggle={(e) => expand(e.currentTarget.open)}>
        <summary>缺陷分析与排期</summary>
        {(expanded || error) && <fieldset className="form-grid sample-fields" disabled={disabled}>
          {extra.map(field)}
        </fieldset>}
        {error && <div role="alert">{error}</div>}
      </details>
    </>
  )
}

export function DefectDetails({ value }: { value: DefectFields }) {
  const { project, visitPlan, canLeaveDialog } = useApp()
  const plans = project.testPlans ?? []
  const links = testLinksOf(value)
  const keys = defectKeys.filter((k) => value[k])
  const gsx = project.defectProfile === 'gsx'
  if (!links.length && !keys.length && !gsx) return null
  return (
    <dl className="sample-details">
      {gsx && <>
        <div><dt>{gsxFields.tester}</dt><dd>{value.tester ?
          <Person id={value.tester} source="directory" /> : '未选择'}</dd></div>
        {textFields.map((key) => value[key] && <div key={key}>
          <dt>{gsxFields[key]}</dt><dd>{value[key]}</dd>
        </div>)}
      </>}
      {links.length > 0 && <div className="sample-content defect-tests">
        <dt>关联测试</dt>
        {links.map((link, i) => {
          const { item } = linkedTest(plans, link)
          const run = item && link.run ? caseHistory(item)[link.run - 1] : undefined
          return <dd key={testLinkKey(link)} aria-label={'测试关联 ' + (i + 1)}>
            {plans.some((p) => p.id === link.planId) && (!link.caseId || item) ?
              <button className="link test-source" onClick={() => {
                if (canLeaveDialog.current?.() !== false) visitPlan({ project: project.id, plan: link.planId,
                  caseId: link.caseId, run: link.run })
              }}>{testCaption(plans, link)}</button> : testCaption(plans, link)}
            {item && run?.result ? <CaseHistory history={[run]} code={item.code + ' 第 ' + link.run + ' 轮'}
              source={item.source?.version === run.version ? item.source : undefined} /> :
              link.run && <small>此轮执行记录不可用</small>}
          </dd>
        })}
      </div>}
      {keys.map((k) => (
        <div key={k} className={isLongField(k) ? 'sample-content' : ''}>
          <dt>{defectLabels[k]}</dt><dd>{value[k]}</dd>
        </div>
      ))}
    </dl>
  )
}
