import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronDown, ChevronLeft, ChevronRight, ClipboardCheck, FlaskConical, Info, Unlink,
} from 'lucide-react'
import { caseResults } from '../../../../shared/defect-fields.mjs'
import { issueKey, statesFor } from '../../../../shared/workspace.mjs'
import { ownerIds } from '../../../../shared/issue-owners.mjs'
import type { JumpTarget } from '../../core/navigation'
import { useApp } from '../../core/workspace'
import { IconButton } from '../../ui/controls'
import type { releaseChecks } from './release-check.mjs'
import './release-check.css'

type Group = ReturnType<typeof releaseChecks>['unbound']
const labels = {
  plans: '测试计划', critical: '关键未测', failed: '失败', blocked: '受阻', untested: '其他未测',
  skipped: '跳过', reviews: '基线', issues: '缺陷',
}
type Scope = keyof typeof labels
type Entry = Group[Scope][number]
const pageSize = 20
export type ReleasePosition = {
  project: number; version: number | null; scope: Scope; page: number; key: string | number
}
export type ReleaseNavigation = {
  jump: (target: JumpTarget, position?: ReleasePosition) => void
  position?: ReleasePosition
}

export function ReleaseCriteria() {
  const [visible, setVisible] = useState(false)
  const id = useId()
  return <div className="rc-criteria">
    <div>
      <ClipboardCheck size={17} /><strong>发布前质量检查</strong>
      <span>仅预警，不限制发布</span>
      <button className="link" aria-expanded={visible} aria-controls={id}
        onClick={() => setVisible(!visible)}><Info size={14} />检查依据</button>
    </div>
    <ul id={id} hidden={!visible}>
      <li>未完成的 P0 / P1 缺陷、当前失败或受阻的用例、基线驳回项触发阻塞预警。</li>
      <li>用例按计划目标版本和当前结果统计。关键用例为 P0 / P1，未设置优先级时取库快照的重要程度。</li>
      <li>基线随来源计划归属。待评审与驳回按用例计，全部已评但尚未完成的基线单列。</li>
      <li>其他未完成缺陷、未测、跳过或评审未完成均需评估。缺陷或计划证据不足时不判定为通过。</li>
    </ul>
  </div>
}

function describe(row: Entry, project: number) {
  if ('baseline' in row) {
    const { baseline, plan, pending, rejected, finishing } = row
    const progress = [
      pending && '待评审 ' + pending + ' 项', rejected && '驳回 ' + rejected + ' 项',
      finishing && '待完成评审',
    ].filter(Boolean).join(' · ') || '已通过'
    return {
      key: baseline.id, title: baseline.name, contact: baseline.reviewer, role: '评审人',
      detail: (plan?.name ?? '来源计划不可用') + ' · ' + progress,
      target: plan && { kind: 'baseline', project, baseline: baseline.id } as const,
    }
  }
  if ('title' in row) {
    return {
      key: row.id, title: issueKey(row.id) + ' · ' + row.title, contact: ownerIds(row), role: '负责人',
      detail: 'P' + row.priority + ' · ' + statesFor(row.workflow)[row.state],
      target: { kind: 'issue', id: row.id } as const,
    }
  }
  const { plan } = row
  const target = { kind: 'plan', project, plan: plan.id } as const
  if ('item' in row) {
    const { item, priority } = row
    const level = priority == null ? '未定优先级' :
      (item.priority == null ? '库重要程度 P' : 'P') + priority
    return {
      key: plan.id + ':' + item.id, title: item.code + ' · ' + item.title,
      detail: plan.name + ' · ' + level + ' · ' + caseResults[item.result],
      contact: item.assignee, role: '指派人', target: { ...target, caseId: item.id },
    }
  }
  return {
    key: plan.id, title: plan.name, contact: plan.details?.owner, role: '负责人', target,
    detail: [plan.details?.state, row.total ? '通过 ' + row.passed + ' / ' + row.total : '暂无用例']
      .filter(Boolean).join(' · '),
  }
}

export function QualityCheck({ group, jump, position, version }: ReleaseNavigation & {
  group: Group; version: number | null
}) {
  const { project, members } = useApp()
  const names = useMemo(() => new Map(members.map((m) => [m.id, m.name])), [members])
  const unbound = version === null
  const saved = position?.version === version && position.project === project.id ? position : undefined
  const [scope, select] = useState<Scope | undefined>(saved?.scope)
  const [index, setPage] = useState(() => {
    if (!saved) return 1
    const at = group[saved.scope].findIndex((row) => describe(row, project.id).key === saved.key)
    return at < 0 ? saved.page : Math.floor(at / pageSize) + 1
  })
  const returning = useRef(!!saved)
  const returnRow = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const id = useId()
  const rows = scope ? group[scope] : []
  const pages = Math.max(1, Math.ceil(rows.length / pageSize))
  const page = Math.min(index, pages)
  useLayoutEffect(() => {
    if (!scope) return
    const destination = (returning.current && returnRow.current) || panel.current
    destination?.focus({ preventScroll: true })
    destination?.scrollIntoView({ block: returning.current ? 'center' : 'nearest' })
    returning.current = false
  }, [scope, index])
  const { total, passed, empty, pending, rejected, finishing } = group
  const hasPlans = group.plans.length > 0
  if (unbound && !scope && !hasPlans && !group.reviews.length && !group.issues.length) return null

  function toggle(key: Scope, tone?: 'warning' | 'danger') {
    const count = group[key].length
    const active = scope === key
    const name = labels[key] + ' ' + count
    if (!count && !active) return <span>{name}</span>
    return <button aria-expanded={active} aria-controls={active ? id : undefined}
      ref={active ? trigger : undefined} data-tone={tone} onClick={() => {
        select(active ? undefined : key)
        setPage(1)
      }}>
      {key === 'plans' && <FlaskConical size={15} />}
      {key === 'reviews' && <ClipboardCheck size={15} />}
      <span>{name}</span>
      {key === 'plans' && empty > 0 && <span data-tone="warning">空计划 {empty}</span>}
      {key === 'reviews' && <>
        {pending > 0 && <span data-tone="warning">待评审 {pending} 项</span>}
        {rejected > 0 && <span data-tone="danger">驳回 {rejected} 项</span>}
        {finishing > 0 && <span data-tone="warning">待完成 {finishing} 条</span>}
        {!pending && !rejected && !finishing && count > 0 && <span>已评审</span>}
      </>}
      <ChevronDown size={13} />
    </button>
  }

  return <section className="rc-check" aria-label={unbound ? '未绑定版本' : '测试与评审'}>
    {unbound && <div className="rc-unbound">
      <Unlink size={14} /><strong>未绑定版本</strong><span>不计入各版本</span>
    </div>}
    <div className="rc-signals">
      {(hasPlans || scope === 'plans') ? toggle('plans') : <span>暂无关联测试计划</span>}
      {!!total && <span>用例通过 {passed} / {total}</span>}
      {(!!total || scope === 'critical') && toggle('critical', 'warning')}
      {(!!total || scope === 'failed') && toggle('failed', 'danger')}
      {(!!total || scope === 'blocked') && toggle('blocked', 'danger')}
      {(!!group.untested.length || scope === 'untested') && toggle('untested', 'warning')}
      {(!!group.skipped.length || scope === 'skipped') && toggle('skipped', 'warning')}
      {group.reviews.length || scope === 'reviews' ? toggle('reviews') : hasPlans && <span>暂无基线</span>}
      {unbound && (!!group.issues.length || scope === 'issues') && toggle('issues', 'warning')}
    </div>
    {scope && <div className="rc-panel" id={id} ref={panel} tabIndex={-1} role="group"
      aria-label={labels[scope] + '明细'} onKeyDown={(event) => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        trigger.current?.focus()
        select(undefined)
      }}>
      {!rows.length && <div role="status">当前已无匹配项</div>}
      {rows.slice((page - 1) * pageSize, page * pageSize).map((row) => {
        const { key, title, detail, contact, role, target } = describe(row, project.id)
        const contacts = Array.isArray(contact) ? contact : contact ? [contact] : []
        const people = contacts.map((id) => names.get(id) ?? '成员 #' + id).join('、')
        return <button className="rc-row" key={scope + ':' + key} disabled={!target}
          ref={scope === saved?.scope && key === saved.key ? returnRow : undefined}
          onClick={() => target && jump(target, { project: project.id, version, scope, page, key })}>
          <span>
            <strong title={title}>{title}</strong>
            <small title={detail}>{detail}</small>
          </span>
          <small title={people}>{role}：{people || '未指定'}</small>
          {target && <ChevronRight size={15} />}
        </button>
      })}
      {pages > 1 && <div className="rc-pager">
        <IconButton name="上一页明细" icon={ChevronLeft} disabled={page === 1} onClick={() => setPage(page - 1)} />
        <span>{page} / {pages}</span>
        <IconButton name="下一页明细" icon={ChevronRight} disabled={page === pages} onClick={() => setPage(page + 1)} />
      </div>}
    </div>}
  </section>
}
