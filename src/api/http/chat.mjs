import express from 'express'
import { chatLimits, chatPageKeys, inlineImage } from '../../shared/chat-content.mjs'
import { inspect } from '../attachments/attachment-validation.mjs'
import { checkChatAccess } from '../workspace/chat.mjs'
import { check } from '../workspace/workspace-rules.mjs'

const fileLimit = chatLimits.bytes
const validId = (id) => Number.isSafeInteger(id) && id > 0

function parseId(value) {
  const id = Number(value)
  check(validId(id) && String(id) === value, '编号不正确')
  return id
}

function members(req) {
  const ids = req.body?.members
  check(Array.isArray(ids) && ids.length && ids.length < 200 && ids.every(validId) &&
    !ids.includes(req.sibActor.id) && ids.length === new Set(ids).size, '请选择有效的会话成员，群聊最多 200 人')
  return ids
}

function history({ before, after, around, sender, q = '' }) {
  const cursors = Object.entries({ before, after, around }).filter(([, v]) => v !== undefined)
  check(cursors.length <= 1 && !(around && (q || sender !== undefined)), '查询位置不正确')
  check(typeof q === 'string' && q.length <= 200 && !q.includes('\0'), '搜索内容不能超过 200 个字符')
  const member = sender === undefined ? undefined : parseId(sender)
  check(member === undefined || member <= 2147483647, '成员编号不正确')
  return { q: q.trim(), sender: member, ...Object.fromEntries(cursors.map(([key, value]) => [key, parseId(value)])) }
}

async function attachment(item) {
  check(item instanceof File && item.size > 0 && item.size <= fileLimit, '请选择小于或等于 10 MB 的非空附件')
  const name = item.name.normalize('NFC').trim()
  check(name.length <= 180 && Buffer.byteLength(name) <= 240 && !name.startsWith('.') &&
    !/[<>:"/\\|?*\p{Cc}\p{Cf}\u2028\u2029]/u.test(name) && !/^(con|prn|aux|nul|com\d|lpt\d)\s*\./i.test(name),
    '附件名称无效，请使用不含路径和特殊字符的短文件名')
  check(/\.(?:png|jpe?g|gif|bmp|webp|txt|log|csv|tsv|json|xml|md|pdf|docx?|xlsx?|pptx?|zip|7z|rar|tar|gz|mp4|mov|wav|mp3|bin|hex)$/i.test(name),
    '仅支持图片、文档、日志、数据文件、压缩包及常见音视频格式', 415)
  const data = Buffer.from(await item.arrayBuffer())
  // Only validated, bounded raster images may be rendered by the client.
  const info = inlineImage(name) ? await inspect(name, data) : { type: 'application/octet-stream', width: 0, height: 0 }
  return { name, data, ...info }
}

async function outgoing(req) {
  check(Buffer.isBuffer(req.body), '请使用消息表单')
  let form
  try {
    form = await new Response(req.body, { headers: { 'Content-Type': req.get('Content-Type') } }).formData()
  } catch {
    check(false, '消息格式不正确')
  }
  for (const key of ['clientId', 'text', 'issue', 'replyTo', 'file', 'page', 'markdown']) {
    check(form.getAll(key).length <= 1, '请勿重复提交同一字段')
  }
  const clientId = form.get('clientId')
  check(typeof clientId === 'string' && /^[a-z0-9._:-]{1,100}$/i.test(clientId), '消息标识不正确')
  const raw = form.get('text') ?? ''
  check(typeof raw === 'string' && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(raw), '消息格式不正确')
  const text = raw.replace(/\r\n?/g, '\n')
  check(text.length <= chatLimits.text, '消息内容不能超过 4000 个字符')
  const issue = form.has('issue') ? parseId(form.get('issue')) : undefined
  const replyTo = form.has('replyTo') ? parseId(form.get('replyTo')) : undefined
  const page = form.get('page') ?? undefined
  check(page === undefined || chatPageKeys.includes(page), '不支持分享此界面')
  const markdown = form.get('markdown') === 'true'
  const legacy = form.has('image')
  check(!legacy || !form.has('attachment'), '附件格式不正确')
  const items = form.getAll(legacy ? 'image' : 'attachment'), offsets = form.getAll('offset')
  check(items.length === offsets.length && items.length + Number(form.has('file')) <= chatLimits.attachments,
    '附件数量或位置不正确')
  const size = [...items, ...form.getAll('file')].reduce((n, item) => n + (item.size || 0), 0)
  check(size <= fileLimit, '图片和附件合计不能超过 10 MB', 413)
  const attachments = []
  let imageCount = 0
  for (const [i, item] of items.entries()) {
    const offset = Number(offsets[i])
    check(Number.isInteger(offset) && String(offset) === offsets[i] && offset >= (attachments.at(-1)?.offset ?? 0) &&
      offset <= text.length && !/[\uDC00-\uDFFF]/.test(text.charAt(offset)), '附件位置不正确')
    const upload = await attachment(item)
    check(!legacy || upload.width, '正文图片仅支持 PNG 和 JPEG', 415)
    if (upload.width) imageCount++
    check(imageCount <= chatLimits.images, '一条消息最多插入 9 张图片')
    attachments.push({ ...upload, offset })
  }
  const file = form.has('file') ? await attachment(form.get('file')) : undefined
  check(text.trim() || issue || file || attachments.length || page, '不能发送空消息')
  return { clientId, text, issue, replyTo, file, attachments, page, markdown }
}

export function mountChat(router, run, notifyChat) {
  const root = '/api/chat/:project'
  const room = root + '/:room'
  router.use(root, (req, _res, next) => {
    const actor = req.sibActor.id
    check(req.get('X-Sib-Actor') === String(actor), '请确认当前账号', 409)
    const project = parseId(req.params.project)
    check(project <= 2147483647, '项目编号不正确')
    req.chatContext = { actor, project }
    next()
  })
  async function respond(req, res, action, fields) {
    const room = req.params.room
    if (room) check(/^[a-z0-9-]{1,64}$/.test(room), '会话编号不正确')
    const input = { ...req.chatContext, room, action, ...fields }
    const { value, notify } = await run(input, req)
    if (notify !== undefined) notifyChat(input.project, notify, action === 'recall' ? input.id : undefined)
    if (action !== 'file') return res.json(value)
    const name = encodeURIComponent(value.filename).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16))
    res.set({
      'Content-Type': value.type,
      'Content-Disposition': "attachment; filename*=UTF-8''" + name,
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
    })
    res.end(value.data)
  }
  router.get(root, (req, res) => respond(req, res, 'list'))
  router.post(root, (req, res) => {
    const ids = members(req)
    const name = req.body.name ?? ''
    check(typeof name === 'string' && name.isWellFormed() && !/[\p{Cc}\p{Cf}]/u.test(name) && name.trim().length <= 40,
      '群名称无效，最多 40 个字符')
    check(name.trim() || ids.length === 1, '请填写群名称')
    check(!name.trim() || ids.length >= 2, '请选择至少两位群成员')
    return respond(req, res, 'create', { name: name.trim(), members: ids })
  })
  router.post(room + '/members', (req, res) => respond(req, res, 'members', { members: members(req) }))
  router.get(room + '/messages', (req, res) => respond(req, res, 'history', history(req.query)))
  router.post(room + '/messages', (req, _res, next) => {
    // Reject read-only accounts before buffering or decoding files; recheck in the transaction.
    checkChatAccess(req.sibActor, { ...req.chatContext, action: 'send' })
    next()
  }, express.raw({ type: 'multipart/form-data', limit: fileLimit + 32768, inflate: false }),
    async (req, res) => respond(req, res, 'send', await outgoing(req)))
  router.get(room + '/files/:id', (req, res) => respond(req, res, 'file', { id: parseId(req.params.id) }))
  router.get(room + '/files/:id/:position', (req, res) => respond(req, res, 'file', {
    id: parseId(req.params.id), position: parseId(req.params.position),
  }))
  for (const action of ['read', 'recall']) {
    router.post(room + '/' + action, (req, res) => {
      check(validId(req.body?.id), '消息编号不正确')
      return respond(req, res, action, { id: req.body.id })
    })
  }
}
