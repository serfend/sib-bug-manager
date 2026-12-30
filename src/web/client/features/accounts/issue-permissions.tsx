import { useState } from 'react'
import { ArrowLeft, FolderKanban, RotateCcw } from 'lucide-react'
import { issueActions, issueActionKeys, issueLimitOptions, issueScope } from '../../../../shared/permissions.mjs'
import type { IssueAction, IssueLimit, IssueRules, Member, Project } from '../../../../shared/workspace-types'
import './issue-permissions.css'

export const groups: { name: string; actions: IssueAction[] }[] = [
  { name: '缺陷内容', actions: ['create', 'edit', 'priority', 'tags', 'assign'] },
  { name: '状态流转', actions: ['progress', 'resolve', 'return', 'accept', 'reopen', 'reject', 'suspend', 'release'] },
  { name: '评论附件', actions: ['comment', 'upload', 'deleteAttachment'] },
  { name: '验证归并', actions: ['linkTests', 'sampleChange', 'archivePlan', 'duplicate'] },
]
const scopes = { reported: '仅本人创建', assigned: '仅本人负责', related: '本人创建或负责', none: '禁止' }

export function IssuePermissions({ member, project, locked, update, back }: {
  member: Member; project: Project; locked: boolean; update: (rules: IssueRules) => void; back: () => void
}) {
  const [group, select] = useState(groups[0])
  const rules = member.issueRules?.[project.id] ?? {}
  const count = Object.keys(rules).length
  const legacy = !project.workflow || project.workflow === 'legacy'
  const unused = (action: IssueAction) => (legacy && ['reject', 'suspend', 'release'].includes(action)) ||
    (project.workflow === 'kanban' && action === 'release')
  function set(action: IssueAction, value: string) {
    const next = { ...rules }
    if (!value) delete next[action]
    else next[action] = value as IssueLimit
    update(next)
  }
  return <div className="issue-permissions">
    <div className="rule-context">
      <button className="link" onClick={back}><ArrowLeft size={15} />项目授权</button>
      <span className="user-role">{member.roleName ?? member.role}</span>
    </div>
    <div className="rule-project">
      <FolderKanban size={18} /><strong>{project.name}</strong>
      <small>{count} 项自定义</small>
    </div>
    <div className="rule-groups" role="group" aria-label="操作分类">
      {groups.map((item) => {
        const custom = item.actions.some((action) => rules[action])
        return <button key={item.name} aria-pressed={group === item} aria-description={custom ? '已自定义' : undefined}
          onClick={() => select(item)}>{item.name}{custom && <i aria-hidden />}</button>
      })}
    </div>
    <div className="rule-list">
      {group.actions.map((action) => {
        const [label, help] = issueActions[action]
        const ceiling = issueScope(member, action)
        const defaultText = ceiling === 'none' ? '角色未授权' : ceiling === 'reported' ? scopes.reported : action === 'deleteAttachment'
          ? '仅本人上传' : action === 'create' ? '允许' : '全部缺陷'
        const inactive = unused(action)
        return <div className="rule-item" key={action}>
          <div><strong>{label}</strong><small>{inactive ? '当前流程无此状态' : help}</small></div>
          <select aria-label={label + '范围'} disabled={locked || inactive || ceiling === 'none'} value={ceiling === 'none' ? '' : rules[action] ?? ''}
            data-limit={rules[action]} onChange={(e) => set(action, e.target.value)}>
            <option value="">{inactive ? '不适用' : '默认 · ' + defaultText}</option>
            {issueLimitOptions(action).map((limit) => {
              if (ceiling === 'reported' && (limit === 'related' || limit === 'reported') && rules[action] !== limit) return null
              const text = ceiling !== 'reported' || limit === 'none' ? scopes[limit]
                : limit === 'assigned' ? '本人创建且负责' : scopes.reported
              return <option value={limit} key={limit}>{text}</option>
            })}
          </select>
        </div>
      })}
    </div>
    <div className="rule-context rule-presets">
      <button className="link" disabled={locked || issueScope(member, 'comment') === 'none'} onClick={() => update(Object.fromEntries(
        issueActionKeys.filter((key) => key !== 'comment' && !unused(key)).map((key) => [key, 'none']),
      ))}>仅允许评论</button>
      <button className="link" disabled={locked || !count} onClick={() => update({})}>
        <RotateCcw size={14} />恢复角色默认
      </button>
    </div>
    {project.defectProfile === 'gsx' && (rules.assign === 'none' || rules.assign === 'assigned') && rules.create !== 'none' &&
      <p className="warning" role="status">此项目新建缺陷必须指定负责人，当前指派范围不允许新建。</p>}
  </div>
}
