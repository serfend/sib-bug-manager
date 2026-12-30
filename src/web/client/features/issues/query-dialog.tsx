import { useState } from 'react'
import { Plus, X } from 'lucide-react'
import { environmentsFor, modules, prioritiesFor, statesFor } from '../../../../shared/workspace.mjs'
import { versionOrder, versionsFor } from '../../../../shared/project-versions.mjs'
import { historical, tagsFor } from '../../../../shared/issue-tags.mjs'
import { defectOptionsFor } from '../../../../shared/defect-fields.mjs'
import { sourceTypes } from '../../../../shared/defect-sources.mjs'
import { useApp } from '../../core/workspace'
import { IconButton, Modal, SelectionGroup } from '../../ui/controls'
import { DepartmentInput } from '../../ui/department-picker'
import { departmentOptions, useTransfers } from './use-transfers'
import { columnLabels, columnsFor, gsxSuggestions } from './columns.mjs'
import { dateColumn, formatQuery, operators, parseQuery, ruleLimit } from './query.mjs'
import type { SortKey } from './view-controls'

type Query = ReturnType<typeof parseQuery>
const blank = { field: 'owner' as SortKey, op: '=', value: '' }
export function QueryDialog({ source, apply, close }: {
  source: string; apply: (query: string) => void; close: () => void
}) {
  const { project, members, issues } = useApp()
  const profile = project.defectProfile
  const { sortKeys } = columnsFor(profile)
  const [query, set] = useState<Query>(() => source ? parseQuery(source, profile) : { join: 'AND', rows: [blank] })
  const [text, write] = useState<string>()
  const { departmentSource } = useTransfers(query.rows.some(row => row.field === 'department'), true)
  const [error, warn] = useState('')
  const names = members.map((m) => m.name)
  const states = statesFor(project.workflow)
  const used = new Set(issues.flatMap((i) => i.tags))
  const tags = tagsFor(project.tagCatalog).filter((t) => !historical(t) || used.has(t.id)).map((t) => t.name)
  const catalog = versionsFor(project.versionCatalog)
  const versions = versionOrder(catalog).map((id) => catalog.items[id].name)
  const choices: Partial<Record<SortKey, string[]>> = {
    ...defectOptionsFor(profile), state: states, tags, module: modules,
    source: Object.values(sourceTypes).map(type => type.name),
    priority: prioritiesFor(profile).map((name, i) => 'P' + i + (profile ? ' ' + name : '')),
    version: versions, environment: environmentsFor(profile), owner: ['未分配', ...names], reporter: names, followers: names,
    ...(profile && { tester: names, department: gsxSuggestions(issues, 'department'),
      affiliation: gsxSuggestions(issues, 'affiliation') }),
    plan: project.testPlans?.map((p) => p.name), caseCode: project.testPlans?.flatMap((p) => p.cases.map((c) => c.code)),
  }
  function update(next: Query) {
    set(next)
    warn('')
  }
  function parse(submit: boolean) {
    try {
      const parsed = parseQuery(text ?? formatQuery(query), profile)
      const normalized = formatQuery(parsed)
      if (normalized.length > 6000) throw Error('查询过长')
      if (submit) apply(normalized)
      else {
        update(parsed)
        write(undefined)
      }
    } catch (e) {
      warn((e as Error).message)
    }
  }
  return (
    <Modal title="组合筛选" close={close} footer={<>
      <button className="link" onClick={() => { write(undefined); update({ join: 'AND', rows: [] }) }}>重置</button>
      <div className="grow" />
      <button className="btn" onClick={close}>取消</button>
      <button className="btn primary" onClick={() => parse(true)}>确定</button>
    </>}>
      <SelectionGroup className="query-modes" aria-label="查询模式">
        <button aria-pressed={text === undefined} onClick={() => text !== undefined && parse(false)}>基本</button>
        <button aria-pressed={text !== undefined} onClick={() => {
          if (text === undefined) { write(formatQuery(query)); warn('') }
        }}>PQL 子集</button>
      </SelectionGroup>
      {text !== undefined ? <label className="field">
        <textarea aria-label="查询表达式" rows={6} value={text} maxLength={6000}
          placeholder={'状态 = "' + states[0] + '" AND 优先级 = "P0"'} onChange={(e) => { write(e.target.value); warn('') }} />
      </label> : <div className="query-builder">
        {query.rows.length > 1 && <select aria-label="条件关系" value={query.join}
          onChange={(e) => update({ ...query, join: e.target.value as Query['join'] })}>
          <option value="AND">满足全部条件</option><option value="OR">满足任意条件</option>
        </select>}
        {query.rows.map((row, index) => {
          const patch = (changes: Partial<typeof row>) => update({
            ...query, rows: query.rows.map((r, i) => i === index ? { ...r, ...changes } : r),
          })
          const date = dateColumn(row.field)
          return <div className="query-row" key={index}>
            <select aria-label="筛选字段" value={row.field}
              onChange={(e) => patch({ ...blank, field: e.target.value as SortKey })}>
              {sortKeys.map((key) => <option key={key} value={key}>{columnLabels[key]}</option>)}
            </select>
            <select aria-label="比较方式" value={row.op} onChange={(e) => patch({ op: e.target.value })}>
              {Object.entries(operators).filter(([op]) => date ? !op.includes('~') : !/[<>]/.test(op))
                .map(([op, label]) => <option key={op} value={op}>{label}</option>)}
            </select>
            {row.field === 'department' ?
              <DepartmentInput label="条件值" compact maxLength={256} placeholder="空值"
                value={row.value} onChange={value => patch({ value })}
                {...departmentOptions(departmentSource, choices.department)} /> : <>
                <input list={'criteria-' + index} type={date ? 'date' : 'text'} aria-label="条件值" maxLength={256}
                  placeholder="空值" value={row.value} onChange={(e) => patch({ value: e.target.value })} />
                <datalist id={'criteria-' + index}>
                  {choices[row.field]?.map((v, i) => <option key={i} value={v} />)}
                </datalist>
              </>}
            <IconButton name="移除条件" icon={X}
              onClick={() => update({ ...query, rows: query.rows.filter((_, i) => i !== index) })} />
          </div>
        })}
        <button className="link" disabled={query.rows.length >= ruleLimit}
          onClick={() => update({ ...query, rows: [...query.rows, blank] })}>
          <Plus size={15} />新增筛选条件
        </button>
      </div>}
      {error && <div role="alert">{error}</div>}
    </Modal>
  )
}
