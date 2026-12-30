import { useState } from 'react'
import { canWriteTests } from '../../../../shared/permissions.mjs'
import type { LibraryVersion, TestPlan } from '../../../../shared/workspace-types'
import { usePageGuard, useSubmission } from '../../core/draft-guard'
import { useApp } from '../../core/workspace'
import { Modal } from '../../ui/controls'
import { VersionFields } from './library-versions'

export type Candidate = { item: LibraryVersion; source?: LibraryVersion; reason?: string }

export function matchPlan(plan: TestPlan) {
  const sources = new Map(plan.cases.filter((c) => c.source).map((c) => [c.source!.id, c]))
  const codes = new Set(plan.cases.map((c) => c.code.trim().toLowerCase()))
  return (item: LibraryVersion): Candidate => {
    const current = sources.get(item.id)
    const source = current?.source
    if (!current || !source) {
      return codes.has(item.code.trim().toLowerCase()) ? { item, reason: '编号冲突' } : { item }
    }
    if (source.version === item.version) return { item, source, reason: '已是最新' }
    if (source.version > item.version) return { item, source, reason: '请刷新用例库' }
    if (current.result || current.history?.length) return { item, source, reason: '已有执行记录，不可升级' }
    return { item, source }
  }
}

export type Review = { scope: string; plan: TestPlan; rows: Candidate[] }

export function PlanningReview({ review, scope, close, selectPlan, refresh, editable }: {
  review: Review; scope: string; close: () => void; selectPlan: (id: number) => void; refresh: () => void
  editable: boolean
}) {
  const { user, change, project } = useApp()
  const { plan, rows } = review
  const [busy, submit] = useSubmission()
  const [conflict, setConflict] = useState(false)
  usePageGuard({ busy })
  const stale = conflict || review.scope !== scope
  const allowed = editable && canWriteTests(user, project.id) && rows.length > 0 && rows.length <= 100 && rows.every((r) => !r.reason)
  const updates = rows.filter((r) => r.source).length
  const dismiss = () => { if (!busy) close() }
  function confirm() {
    if (!allowed || stale || busy) return
    return submit(async () => {
      const id = await change({ kind: 'testLibrary', action: 'plan', planId: plan.id, rev: plan.rev,
        items: rows.map(({ item }) => ({ id: item.id, version: item.version })) }, '已更新计划用例',
        () => { setConflict(true); refresh() })
      if (id === undefined) return
      close()
      selectPlan(plan.id)
    })
  }

  return <Modal title={allowed ? '规划用例' : '版本对比'} close={dismiss} footer={<>
    <button className="btn" onClick={dismiss} disabled={busy}>{allowed ? '取消' : '返回'}</button>
    {allowed && <button className="btn primary" disabled={busy || stale} onClick={confirm}>
      {updates === rows.length ? '确认更新' : '确认规划'}
    </button>}
  </>}>
    <div className="library-review">
      {stale && !busy && <div className="warning" role="alert">计划或用例库已更新，请重新选择用例。</div>}
      <strong>计划：{plan.name}</strong>
      {allowed && <div>新增 {rows.length - updates} 条 · 更新 {updates} 条</div>}
      {rows.map(({ item, source, reason }) => <details key={item.id} open={rows.length === 1}>
        <summary>
          <b>{item.code}</b> · {item.title}
          <span>{source ? '计划 v' + source.version + ' → 库 v' + item.version : '新增 v' + item.version}</span>
        </summary>
        {reason && <div className="warning">{reason}</div>}
        <VersionFields item={item} previous={source}
          headings={source && ['计划 v' + source.version, '库 v' + item.version]} />
      </details>)}
    </div>
  </Modal>
}
