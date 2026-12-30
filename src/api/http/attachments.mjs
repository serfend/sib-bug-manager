import express from 'express'
import { attachmentKindHeader, isAttachmentImage } from '../../shared/attachments.mjs'
import { canDeleteAttachment, canWriteIssues } from '../../shared/permissions.mjs'
import { check } from '../workspace/workspace-rules.mjs'
import { MB, limits, filename, inspect, checkQuota } from '../attachments/attachment-validation.mjs'
import { sqliteAttachments } from '../sqlite/sqlite-attachments.mjs'

export function mountAttachments(app, store) {
  const attachments = store.attachments ?? sqliteAttachments(store)
  const { broadcast } = store
  const base = '/api/issues/:id/attachments'
  const item = base + '/:attachment'
  function context(req) {
    const issue = Number(req.params.id)
    check(Number.isSafeInteger(issue) && issue > 0 && String(issue) === req.params.id, '缺陷不存在', 404)
    const id = Number(req.params.attachment)
    if (req.params.attachment !== undefined) {
      check(Number.isSafeInteger(id) && id > 0 && String(id) === req.params.attachment, '附件不存在或已删除', 404)
    }
    return {
      issue, id, session: req.sibSession,
      recheck() {
        req.recheckAccess?.()
        return req.sibActor
      },
    }
  }
  app.use(base, async (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    await attachments.authorize(req.sibActor, context(req), req.method)
    next()
  })
  app.get(base, async (req, res) => {
    const { files, actor, project } = await attachments.list(context(req))
    const writable = canWriteIssues(actor, project)
    const attachmentsList = files.map((file) => ({ ...file, canDelete: writable && canDeleteAttachment(actor, file) }))
    res.json({ attachments: attachmentsList, limits })
  })
  const raw = express.raw({ type: 'application/octet-stream', limit: limits.file, inflate: false })
  app.post(base, raw, async (req, res) => {
    check(req.is('application/octet-stream'), '请以二进制格式上传附件', 415)
    const name = filename(req.get('X-Sib-Filename'))
    const details = await inspect(name, req.body, req.get(attachmentKindHeader))
    const file = await attachments.upload(context(req), { name, ...details, data: req.body }, checkQuota)
    req.sibResult = file.id
    broadcast({ issues: [Number(req.params.id)] })
    res.status(201).json({ ...file, canDelete: true })
  })
  app.get(item, async (req, res) => {
    const file = await attachments.download(context(req))
    const image = isAttachmentImage(file.type)
    const inline = req.query.preview === '1' && image
    const downloadType = file.type === 'text/plain' ? 'text/plain; charset=utf-8' : 'application/octet-stream'
    const name = encodeURIComponent(file.name).replace(/['()*]/g, (s) => '%' + s.charCodeAt(0).toString(16))
    res.set({
      'Content-Type': image ? file.type : downloadType,
      'Content-Disposition': (inline ? 'inline' : 'attachment') + "; filename*=UTF-8''" + name,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cross-Origin-Resource-Policy': 'same-origin',
    })
    res.end(file.data)
  })
  app.delete(item, async (req, res) => {
    await attachments.remove(context(req), (actor, file) =>
      check(canDeleteAttachment(actor, file), '仅有协作权限的上传者或项目管理员可以删除附件', 403),
    )
    broadcast({ issues: [Number(req.params.id)] })
    res.status(204).end()
  })
  app.use(base, (error, _req, res, next) => {
    if (res.headersSent) return next(error)
    if (error.type === 'entity.too.large')
      return res.status(413).json({ message: `单个附件不能超过 ${limits.file / MB} MB` })
    if (error.type) return res.status(400).json({ message: '附件请求格式有误' })
    if (!error.status) console.error(error)
    res
      .status(error.status || 500)
      .json({ message: error.status ? error.message : '附件操作失败，请稍后重试' })
  })
}
