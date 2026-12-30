import express from 'express'
import { inspect } from '../attachments/attachment-validation.mjs'
import { checkChatAccess } from '../workspace/chat.mjs'
import { check } from '../workspace/workspace-rules.mjs'

const fileLimit = 10 * 1024 * 1024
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

function history({ before, after, around, q = '' }) {
  const cursors = Object.entries({ before, after, around }).filter(([, v]) => v !== undefined)
  check(cursors.length <= 1 && !(q && around), '查询位置不正确')
  check(typeof q === 'string' && q.length <= 200 && !q.includes('\0'), '搜索内容不能超过 200 个字符')
  return { q: q.trim(), ...Object.fromEntries(cursors.map(([key, value]) => [key, parseId(value)])) }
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
  const type = /\.(?:png|jpe?g)$/i.test(name) ? (await inspect(name, data)).type : 'application/octet-stream'
  return { name, type, data }
}

async function outgoing(req) {
  check(Buffer.isBuffer(req.body), '请使用消息表单')
  let form
  try {
    form = await new Response(req.body, { headers: { 'Content-Type': req.get('Content-Type') } }).formData()
  } catch {
    check(false, '消息格式不正确')
  }
  for (const key of ['clientId', 'text', 'issue', 'replyTo', 'file']) {
    check(form.getAll(key).length <= 1, '请勿重复提交同一字段')
  }
  const clientId = form.get('clientId')
  check(typeof clientId === 'string' && /^[a-z0-9._:-]{1,100}$/i.test(clientId), '消息标识不正确')
  const raw = form.get('text') ?? ''
  check(typeof raw === 'string' && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(raw), '消息格式不正确')
  const text = raw.replace(/\r\n?/g, '\n').trim()
  check(text.length <= 4000, '消息内容不能超过 4000 个字符')
  const issue = form.has('issue') ? parseId(form.get('issue')) : undefined
  const replyTo = form.has('replyTo') ? parseId(form.get('replyTo')) : undefined
  const file = form.has('file') ? await attachment(form.get('file')) : undefined
  check(text || issue || file, '不能发送空消息')
  return { clientId, text, issue, replyTo, file }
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
  for (const action of ['read', 'recall']) {
    router.post(room + '/' + action, (req, res) => {
      check(validId(req.body?.id), '消息编号不正确')
      return respond(req, res, action, { id: req.body.id })
    })
  }
}
