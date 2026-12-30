import { useState } from 'react'
import { caseResults } from '../../../../shared/defect-fields.mjs'
import { canWriteTests } from '../../../../shared/permissions.mjs'
import { priorities } from '../../../../shared/workspace.mjs'
import type { TestCase, TestPlan } from '../../../../shared/workspace-types'
import { canDiscard, usePageGuard, useSubmission } from '../../core/draft-guard'
import { useApp } from '../../core/workspace'
import { Modal } from '../../ui/controls'
import { caseMember, casePriority } from './case-runs'
import './bulk-cases.css'

export function BulkCases({ plan, rev, targets, close }: {
  plan: TestPlan; rev: number; targets: TestCase[]; close: (saved?: boolean) => void
}) {
  const { user, members, directory, change, project } = useApp()
  const [saving, save] = useSubmission()
  const [assignee, assign] = useState('')
  const [priority, prioritize] = useState('')
  const [result, choose] = useState('')
  const [note, write] = useState('')
  const collaborators = members.filter((m) => canWriteTests(m, project.id))
  const unavailable = assignee !== '' && assignee !== 'none' && !collaborators.some((m) => m.id === +assignee)
  const readonly = !canWriteTests(user, project.id)
  const stale = rev !== plan.rev
  const modified = assignee !== '' || priority !== '' || result !== ''
  const status = { busy: saving, modified }
  usePageGuard(status)
  const dismiss = () => { if (canDiscard(status)) close() }
  const frozen = saving || readonly || stale
  const trimmed = note.trim()
  const disabled = frozen || unavailable || !modified || !targets.length || trimmed.length > 500

  function submit() {
    if (disabled) return
    return save(async () => {
      const patch = {
        ...(assignee !== '' && { assignee: assignee === 'none' ? null : +assignee }),
        ...(priority !== '' && { priority: priority === 'none' ? null : +priority }),
        ...(result !== '' && { result: +result, note: trimmed || undefined }),
      }
      const id = await change({ kind: 'testPlan', action: 'bulk', planId: plan.id, rev,
        caseIds: targets.map((c) => c.id), patch }, '已更新 ' + targets.length + ' 个用例')
      if (id !== undefined) close(true)
    })
  }

  return <Modal title="批量操作" close={dismiss} footer={<>
    <button className="btn" disabled={saving} onClick={dismiss}>取消</button>
    <button className="btn primary" form="bulk-cases" type="submit" disabled={disabled}>确认批量操作</button>
  </>}>
    <form id="bulk-cases" onSubmit={(e) => { e.preventDefault(); submit() }}>
      <details>
        <summary>已选 {targets.length} 个用例</summary>
        <div>{targets.map((item) => <div key={item.id}>
          <div>{item.code}{item.source && ' · v' + item.source.version} · {item.title}</div>
          <small>{caseMember(directory, item.assignee)} · {casePriority(item.priority)} · {caseResults[item.result]}</small>
        </div>)}</div>
      </details>
      {readonly ? <div className="warning" role="alert">当前角色只读</div>
        : stale && !saving && <div className="warning" role="alert">计划已更新，请关闭后重新选择用例。</div>}
      <div className="case-bulk-grid">
        <label className="field">指派人
          <select aria-label="批量指派人" disabled={frozen} value={assignee} onChange={(e) => assign(e.target.value)}>
            <option value="">不更改</option>
            <option value="none">清除指派</option>
            {unavailable && <option value={assignee} disabled>{caseMember(directory, +assignee)}（不可指派）</option>}
            {collaborators.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </label>
        <label className="field">优先级
          <select aria-label="批量优先级" disabled={frozen} value={priority} onChange={(e) => prioritize(e.target.value)}>
            <option value="">不更改</option>
            <option value="none">清除优先级</option>
            {priorities.map((p, i) => <option key={p} value={i}>{casePriority(i)}</option>)}
          </select>
        </label>
      </div>
      {unavailable && <div className="warning" role="alert">指派人需要该项目的协作权限</div>}
      <label className="field">执行结果
        <select aria-label="批量执行结果" disabled={frozen} value={result} onChange={(e) => {
          if (!e.target.value && note) {
            if (!canDiscard({ busy: saving, modified: true })) return
            write('')
          }
          choose(e.target.value)
        }}>
          <option value="">不更改</option>
          {caseResults.map((label, i) => <option key={label} value={i}>{i ? label : '重置为未测'}</option>)}
        </select>
      </label>
      {result !== '' && <label className="field">执行备注
        <small aria-hidden="true">{trimmed.length} / 500</small>
        <textarea rows={3} aria-label="批量执行备注" disabled={frozen} value={note}
          aria-invalid={trimmed.length > 500} onChange={(e) => write(e.target.value)} />
      </label>}
      {trimmed.length > 500 && <div role="alert" className="warning">执行备注不能超过 500 字</div>}
    </form>
  </Modal>
}
