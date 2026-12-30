import { canDeleteAttachment } from '../../shared/permissions.mjs'
import { evidenceLimits as limits } from '../../shared/step-evidence.mjs'
import { check, checkAttachmentWrite, hasAccess } from './workspace-rules.mjs'

export const evidenceColumns = 'id, step, "user", type, size, created, sha256'
export const evidenceInsert = 'INSERT INTO step_evidence (project,plan,case_id,run,step,id,"user",type,size,created,sha256,data)'
export const evidenceScope = ({ project, plan, caseId, run }) => [project, plan, caseId, run]
export const evidenceValues = (ctx, { type, size, created, sha256, data }) =>
  [...evidenceScope(ctx), ctx.step, ctx.id, ctx.actor, type, size, created, sha256, data]

export function verifyEvidenceTarget(ctx, actor, plans, writing) {
  check(actor && actor.id === ctx.actor, '登录已失效，请重新登录', 401)
  check(hasAccess(actor, ctx.project), '项目不存在或无权访问', 403)
  if (writing) checkAttachmentWrite(actor, ctx.project, 'tests')
  const plan = plans?.find((p) => p.id === ctx.plan)
  const item = plan?.cases.find((c) => c.id === ctx.caseId)
  // Reset entries count towards the immutable history position, but are not executions.
  const run = item?.history?.[ctx.run - 1]
  check(run?.result && !run.legacy, '执行记录不可用', 404)
  if (ctx.step) check(run.stepResults?.[ctx.step - 1]?.result, '此轮没有该步骤的执行结果', 404)
}

export function verifyUpload(file, upload, usage) {
  if (file) {
    check(file.user === upload.user && file.sha256 === upload.sha256 && file.type === upload.type,
      '附件编号冲突，请重新选择文件', 409)
    return
  }
  check(Number(usage.count) < limits.count, '每次执行最多 10 个附件', 413)
  check(Number(usage.bytes) + upload.size <= limits.run, '每次执行的附件总量不能超过 20 MB', 413)
  check(Number(usage.total) + upload.size <= limits.project, '项目执行附件总量不能超过 500 MB', 413)
}

export function verifyRemoval(actor, file) {
  check(canDeleteAttachment(actor, file), '仅有协作权限的上传者或项目管理员可以删除附件', 403)
}
