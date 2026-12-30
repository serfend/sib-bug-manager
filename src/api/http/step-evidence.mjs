import { createHash } from 'node:crypto'
import express from 'express'
import { canDeleteAttachment, canWriteTests, hasAccess } from '../../shared/permissions.mjs'
import { evidenceLimits as limits, maskEvidenceLog } from '../../shared/step-evidence.mjs'
import { verifyBytes } from '../attachments/attachment-files.mjs'
import { inspect } from '../attachments/attachment-validation.mjs'
import { sqliteStepEvidence } from '../sqlite/step-evidence.mjs'
import { check } from '../workspace/workspace-rules.mjs'

function number(value, min = 1) {
  const n = Number(value)
  check(Number.isInteger(n) && n >= min && n <= 2147483647 && String(n) === value, '执行记录参数无效', 400)
  return n
}

function metadata({ run, project }, { id, step, user, type, size, created }, actor) {
  const prefix = '第' + run + '轮-' + (step ? '步骤' + step : '整体') + '-' + id.slice(0, 8)
  const name = prefix + (type === 'image/png' ? '.png' : '.log')
  return { id, step, user, type, size, created, name,
    canDelete: canWriteTests(actor, project) && canDeleteAttachment(actor, { user }) }
}

async function inspectEvidence(data) {
  check(Buffer.isBuffer(data) && data.length, '不能上传空文件')
  const image = data[0] === 0x89
  if (!image) check(data.length <= limits.log, '日志不能超过 512 KB', 413)
  const { type } = await inspect(image ? 'masked.png' : 'masked.log', data)
  if (image) {
    // inspect has already verified chunk boundaries, CRCs and decoded pixel limits.
    for (let offset = 8; offset < data.length; offset += 12 + data.readUInt32BE(offset)) {
      const chunk = data.toString('latin1', offset + 4, offset + 8)
      check(!['eXIf', 'tEXt', 'zTXt', 'iTXt'].includes(chunk), '截图含元数据，请重新遮挡后导出')
    }
  } else {
    const text = data.toString('utf8')
    check(text === maskEvidenceLog(text), '日志仍含疑似敏感信息，请先遮盖')
  }
  return { type, data, size: data.length, created: Date.now(), sha256: createHash('sha256').update(data).digest('hex') }
}

export function mountStepEvidence(router, store, accounts) {
  const perform = store.stepEvidence ?? sqliteStepEvidence(store)
  const base = '/api/step-evidence/:project/:plan/:caseId/:run'
  const item = base + '/:step/:id'
  function context(req) {
    const { project, plan, caseId, run, step, id } = req.params
    const ctx = {
      project: number(project), plan: number(plan), caseId: number(caseId), run: number(run),
      step: step === undefined ? undefined : number(step, 0), id,
      actor: req.sibActor.id, session: req.sibSession, current: () => accounts.current(req),
    }
    check(hasAccess(req.sibActor, ctx.project), '项目不存在或无权访问', 403)
    if (id !== undefined) check(/^[0-9a-f]{32}$/.test(id), '附件编号无效')
    return ctx
  }
  router.get(base, async (req, res) => {
    const ctx = context(req)
    const { files, actor } = await perform(ctx, 'list')
    res.json({ files: files.map((file) => metadata(ctx, file, actor)), limits })
  })
  const raw = express.raw({ type: 'application/octet-stream', limit: limits.file, inflate: false })
  router.post(item, async (req, _res, next) => {
    check(req.is('application/octet-stream'), '请以二进制格式上传脱敏附件', 415)
    await perform(context(req), 'prepare')
    next()
  }, raw, async (req, res) => {
    const ctx = context(req)
    const details = await inspectEvidence(req.body)
    const file = await perform(ctx, 'upload', { ...details, id: ctx.id, step: ctx.step, user: ctx.actor })
    res.status(201).json(metadata(ctx, file, req.sibActor))
  })
  router.get(item, async (req, res) => {
    const ctx = context(req)
    const file = await perform(ctx, 'download')
    try {
      verifyBytes(file.data, file.size, file.sha256)
    } catch {
      check(false, '附件校验失败，请联系管理员', 503)
    }
    const { name, type } = metadata(ctx, file, req.sibActor)
    res.set({
      'Content-Type': type === 'image/png' ? type : 'text/plain; charset=utf-8',
      'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(name),
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cross-Origin-Resource-Policy': 'same-origin',
    })
    res.end(file.data)
  })
  router.delete(item, async (req, res) => {
    await perform(context(req), 'remove')
    res.status(204).end()
  })
}
