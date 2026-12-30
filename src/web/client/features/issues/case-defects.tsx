import { useState } from 'react'
import { Bug, Link2, Unlink } from 'lucide-react'
import { caseHistory, caseResults, sameTestLink, testLinkKey, testLinksOf } from '../../../../shared/defect-fields.mjs'
import { canCreateIssue, canIssue, issueScope } from '../../../../shared/permissions.mjs'
import { issueKey, statesFor } from '../../../../shared/workspace.mjs'
import type { Issue, TestCase, TestLink, TestPlan } from '../../../../shared/workspace-types'
import { useApp } from '../../core/workspace'
import { usePageGuard, useSubmission } from '../../core/draft-guard'
import { stamp } from '../../core/time'
import { IconButton, Modal } from '../../ui/controls'
import { linkableRuns } from './test-link-fields.mjs'

export function CaseDefects({ plan, item, close, create, initialRun = 0 }: {
  plan: TestPlan; item: TestCase; close: () => void; create: (link: TestLink) => void; initialRun?: number
}) {
  const { user, issues, open, change, project } = useApp()
  const states = statesFor(project.workflow)
  const [busy, submit] = useSubmission()
  usePageGuard(busy ? { busy } : undefined)
  const [query, search] = useState('')
  const [run, choose] = useState(initialRun)
  const editable = issueScope(user, 'linkTests', project.id) !== 'none'
  const link = { planId: plan.id, caseId: item.id, ...(run && { run }) }
  const history = caseHistory(item)
  const stale = run > 0 && !history[run - 1]?.result
  const local = issues.filter((i) => i.project === project.id)
  const linked = local.flatMap((issue) => testLinksOf(issue)
    .filter((l) => l.planId === plan.id && l.caseId === item.id).map((target) => ({ issue, target })))
  const q = query.toLowerCase().trim()
  const results = q ? local.filter((i) => canIssue(user, 'linkTests', i) &&
    (issueKey(i.id) + ' ' + i.title).toLowerCase().includes(q) &&
    !testLinksOf(i).some((l) => sameTestLink(l, link))).slice(0, 20) : []
  function update(issue: Issue, unlink?: TestLink) {
    const links = testLinksOf(issue)
    const testLinks = unlink ? links.filter((l) => !sameTestLink(l, unlink)) : [...links, link]
    return submit(async () => {
      const result = await change({ kind: 'edit', targets: [{ id: issue.id, rev: issue.rev }], fields: { testLinks } },
        unlink ? '已解除关联' : '已关联缺陷')
      if (result !== undefined && initialRun && !unlink) close()
    })
  }
  return <Modal title={'关联缺陷 · ' + item.code} close={() => { if (!busy) close() }}>
    <div className="case-links">
      {editable && <>
        <div className="case-link-tools">
          <label className="field">关联范围
            <select value={run} disabled={busy} onChange={(e) => choose(+e.target.value)}>
              <option value="0">当前用例</option>
              {stale && <option disabled value={run}>第 {run} 条 · 已不可用</option>}
              {linkableRuns(item).map(({ number, run: record }) =>
                <option key={number} value={number}>
                  第 {number} 条 · {caseResults[record.result]} · {stamp(record.executed)}
                </option>)}
            </select>
          </label>
          {canCreateIssue(user, project, true) && <button className="btn" disabled={busy || stale} onClick={() => { close(); create(link) }}>
            <Bug size={16} />新建缺陷
          </button>}
        </div>
        <label className="field">关联已有缺陷
          <input type="search" value={query} placeholder="搜索本项目编号或标题" disabled={busy}
            onChange={(e) => search(e.target.value)} />
        </label>
        {results.map((i) => <div className="case-link-row" key={i.id}>
          <div><span>{issueKey(i.id)} · {i.title}</span><small>{states[i.state]}</small></div>
          <IconButton icon={Link2} name={'关联 ' + issueKey(i.id)} disabled={busy || stale} onClick={() => update(i)} />
        </div>)}
        {q && !results.length && <small>没有匹配的可关联缺陷</small>}
      </>}
      <h3>已关联</h3>
      {linked.map(({ issue, target }) => {
        const record = target.run ? history[target.run - 1] : undefined
        const scope = target.run ? '第 ' + target.run + ' 条' : '当前用例'
        return <div className="case-link-row" key={issue.id + ':' + testLinkKey(target)}>
          <div>
            <button className="link" disabled={busy} onClick={() => { close(); open(issue.id) }}>
              {issueKey(issue.id)} · {issue.title}
            </button>
            <small>{states[issue.state]} · {scope}{record && ' · ' + caseResults[record.result]}</small>
          </div>
          {canIssue(user, 'linkTests', issue) && <IconButton icon={Unlink} name={'解除关联 ' + issueKey(issue.id) + ' ' + scope}
            disabled={busy} onClick={() => update(issue, target)} />}
        </div>
      })}
      {!linked.length && <small>暂无关联缺陷</small>}
    </div>
  </Modal>
}
