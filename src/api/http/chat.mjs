import express from 'express'
import { idleAfter, presenceModes } from '../../shared/chat-presence.mjs'
import { announcementLimits, cardLimit, defaultNotifications, groupLimit, policyBatchLimit, remarkLimit } from '../../shared/chat-members.mjs'
import { chatLimits, chatPageKeys, inlineImage, isChatCardRef, messageSelectionLimit } from '../../shared/chat-content.mjs'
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

function selection(ids) {
  check(Array.isArray(ids) && ids.length && ids.length <= messageSelectionLimit && ids.every(validId) &&
    new Set(ids).size === ids.length, '请选择 1 至 ' + messageSelectionLimit + ' 条不同的消息')
  return ids
}

function members(req) {
  const ids = req.body?.members
  check(Array.isArray(ids) && ids.length && ids.length < groupLimit && ids.every(validId) &&
    !ids.includes(req.sibActor.id) && ids.length === new Set(ids).size, '请选择有效的会话成员，群聊最多 200 人')
  return ids
}

function history({ before, after, around, sender, filter, q = '' }) {
  const cursors = Object.entries({ before, after, around }).filter(([, v]) => v !== undefined)
  check(filter === undefined || ['featured', 'todo', 'done'].includes(filter), '消息筛选条件无效')
  check(cursors.length <= 1 && !(around && (q || sender !== undefined || filter)), '查询位置不正确')
  check(typeof q === 'string' && q.length <= 200 && !q.includes('\0'), '搜索内容不能超过 200 个字符')
  const member = sender === undefined ? undefined : parseId(sender)
  check(member === undefined || member <= 2147483647, '成员编号不正确')
  return { q: q.trim(), sender: member, filter, ...Object.fromEntries(cursors.map(([key, value]) => [key, parseId(value)])) }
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
  for (const key of ['clientId', 'text', 'issue', 'replyTo', 'file', 'page', 'card', 'markdown']) {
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
  let card
  if (form.has('card')) {
    const rawCard = form.get('card')
    check(typeof rawCard === 'string' && rawCard.length <= 128, '名片格式不正确')
    try { card = JSON.parse(rawCard) } catch { check(false, '名片格式不正确') }
    check(isChatCardRef(card), '名片格式不正确')
  }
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
  check(text.trim() || issue || file || attachments.length || page || card, '不能发送空消息')
  return { clientId, text, issue, replyTo, file, attachments, page, card, markdown }
}

function cardName(name) {
  check(typeof name === 'string' && name.isWellFormed() && name.trim().length <= cardLimit &&
    !/[@\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(name), '群昵称最多 24 个字符，不能包含 @ 或控制字符')
  return name.trim()
}

function configuredIceServers(raw) {
  // An explicit list always replaces the public default, including [] for LAN-only deployments.
  if (raw === undefined) return [{ urls: 'stun:stun.cloudflare.com:3478' }]
  if (!raw) return []
  try {
    const servers = JSON.parse(raw)
    if (Array.isArray(servers) && servers.length <= 8) return servers.map(({ urls, username, credential }) => {
      const list = Array.isArray(urls) ? urls : [urls]
      if (!list.length || !list.every(url => typeof url === 'string' && /^(stuns?|turns?):[^\s]+$/.test(url))) throw Error()
      if (username === undefined && credential === undefined) return { urls }
      if (typeof username !== 'string' || typeof credential !== 'string') throw Error()
      return { urls, username, credential }
    })
  } catch { /* Never put TURN credentials in startup errors. */ }
  throw Error('SIB_CHAT_ICE_SERVERS 格式无效')
}

function checkPolicy(delivery, notifications, partial = false) {
  if (delivery !== undefined) {
    check(['notify', 'silent', 'blocked'].includes(delivery?.mode) && typeof delivery.folded === 'boolean' &&
      !(delivery.mode === 'blocked' && delivery.folded), '消息免打扰选项无效')
  }
  if (notifications !== undefined) {
    const keys = Object.keys(notifications ?? {})
    check(keys.length && (partial || keys.length === Object.keys(defaultNotifications).length) &&
      keys.every(key => Object.hasOwn(defaultNotifications, key) && typeof notifications[key] === 'boolean'),
    '群通知设置无效')
  }
}

export function mountChat(router, run, notifyChat, notifyMoments, turn) {
  const managed = process.env.SIB_CHAT_ICE_SERVERS === undefined
  const iceServers = configuredIceServers(process.env.SIB_CHAT_ICE_SERVERS)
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
    const { value, notify, moments } = await run(input, req)
    if (notify !== undefined) notifyChat(action === 'contactProfile' || action === 'friend' ? undefined : input.project,
      notify, action === 'recall' ? input.id : undefined)
    if (moments) notifyMoments?.(new Set(moments), false)
      .catch(() => console.warn('SibTrack: 朋友圈提示发送失败，将由客户端刷新'))
    if (action === 'assistStatus' && value.state === 'accepted') {
      const relay = managed && turn ? await turn.servers(input.actor, input.id) : []
      return res.json({ ...value, iceServers: [...iceServers, ...relay], trickle: true })
    }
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
  router.post(root + '/presence', (req, res) => {
    const { client, idle = 0, mode, leave = false } = req.body ?? {}
    check(typeof client === 'string' && /^[a-f0-9]{32}$/.test(client), '客户端标识不正确')
    check(Number.isSafeInteger(idle) && idle >= 0 && idle <= idleAfter, '空闲时间不正确')
    check(typeof leave === 'boolean' && (mode === undefined || (!leave && presenceModes.includes(mode))), '在线状态无效')
    return respond(req, res, 'presence', { digest: req.sibSession, client, idle, mode, leave })
  })
  router.get(root + '/contacts', (req, res) => respond(req, res, 'contacts'))
  router.post(root + '/contacts/:member/profile', (req, res) =>
    respond(req, res, 'contactProfile', { member: parseId(req.params.member), profile: req.body ?? {} }))
  router.post(root + '/friends', (req, res) => {
    const { member, kind, token } = req.body ?? {}
    check(validId(member) && ['request', 'accept', 'decline', 'cancel', 'remove'].includes(kind) &&
      (kind === 'request' || (typeof token === 'string' && token.length === 36)), '好友操作无效')
    return respond(req, res, 'friend', { member, kind, token })
  })
  router.post(root + '/contacts', (req, res) => {
    const { rev, ...change } = req.body ?? {}
    check(Number.isSafeInteger(rev) && rev >= 0, '联系人分组版本不正确')
    return respond(req, res, 'updateContacts', { rev, change })
  })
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
  router.post(room + '/announcement', (req, res) => {
    const { kind, id, title = '', text } = req.body ?? {}
    check(['publish', 'withdraw', 'confirm'].includes(kind), '群公告操作无效')
    check((kind === 'publish' && id === null) || (typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id)),
      '群公告版本不正确')
    if (kind !== 'publish') return respond(req, res, 'announcement', { change: { kind, id } })
    check(typeof title === 'string' && title.isWellFormed() && title.length <= announcementLimits.title &&
      !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(title), '公告标题最多 60 个字符，不能包含换行或控制字符')
    check(typeof text === 'string' && text.isWellFormed() && /[^\s\p{Cf}]/u.test(text) &&
      !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(text), '请填写有效的公告内容')
    const content = text.replace(/\r\n?/g, '\n')
    check(content.length <= announcementLimits.text, '公告内容最多 2000 个字符')
    return respond(req, res, 'announcement', { change: { kind, id, title: title.trim(), text: content.trim() } })
  })
  router.post(room + '/inbox', (req, res) => {
    const { kind, through, clearHistory } = req.body ?? {}
    check(['hide', 'delete', 'restore'].includes(kind), '会话操作无效')
    if (kind !== 'restore') check(through === 0 || validId(through), '消息编号不正确')
    if (kind === 'delete') check(typeof clearHistory === 'boolean', '请选择是否删除聊天记录')
    return respond(req, res, 'inbox', { change: { kind, through, clearHistory } })
  })
  router.post(root + '/group-policies', (req, res) => {
    const { changes } = req.body ?? {}
    check(Array.isArray(changes) && changes.length && changes.length <= policyBatchLimit, '请选择有效数量的群聊')
    const ids = new Set()
    for (const change of changes) {
      check(typeof change?.id === 'string' && /^[a-z0-9-]{1,64}$/.test(change.id) && !ids.has(change.id), '群聊编号无效或重复')
      ids.add(change.id)
      check(change.delivery !== undefined || change.notifications !== undefined, '请设置群消息策略')
      checkPolicy(change.delivery, change.notifications, true)
    }
    return respond(req, res, 'groupPolicies', { changes })
  })
  router.post(room + '/profile', (req, res) => {
    const { remark, nickname, delivery, notifications } = req.body ?? {}
    check([remark, nickname, delivery, notifications].some(value => value !== undefined), '请填写群聊设置')
    checkPolicy(delivery, notifications)
    if (remark !== undefined) {
      check(typeof remark === 'string' && remark.isWellFormed() && remark.trim().length <= remarkLimit &&
        !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(remark), '群聊备注最多 40 个字符，不能包含控制字符')
    }
    return respond(req, res, 'profile', {
      remark: remark?.trim(), nickname: nickname === undefined ? undefined : cardName(nickname), delivery, notifications,
    })
  })
  router.post([room + '/members/manage', room + '/members/:member'], (req, res) => {
    const targets = req.params.member ? [parseId(req.params.member)] : members(req)
    const { kind, enabled, name, names } = req.body ?? {}
    if (kind === 'card') {
      if (!req.params.member) check(names && typeof names === 'object' && !Array.isArray(names), '请分别设置群名片')
      const cards = Object.fromEntries(targets.map(id => [id, cardName(req.params.member ? name : names[id])]))
      return respond(req, res, 'manage', { members: targets, change: { kind, names: cards } })
    }
    check(kind === 'remove' || (['admin', 'silence'].includes(kind) && typeof enabled === 'boolean'), '成员操作无效')
    return respond(req, res, 'manage', { members: targets, change: { kind, enabled } })
  })
  router.get(room + '/messages', (req, res) => respond(req, res, 'history', history(req.query)))
  router.post(room + '/batch', (req, res) => {
    const { ids, operation } = req.body ?? {}
    check(operation === 'delete' || operation === 'recall', '批量操作无效')
    return respond(req, res, 'batch', { ids: selection(ids), operation })
  })
  router.post(room + '/forward', (req, res) => {
    const { source, ids, clientId, text = '' } = req.body ?? {}
    check(typeof source === 'string' && /^[a-z0-9-]{1,64}$/.test(source), '原会话编号不正确')
    check(typeof clientId === 'string' && /^[a-z0-9._:-]{1,100}$/i.test(clientId), '消息标识不正确')
    check(typeof text === 'string' && text.isWellFormed() && text.length <= 500 && !/[\p{Cc}]/u.test(text), '转发附言最多 500 个字符')
    return respond(req, res, 'send', { clientId, text, forward: { source, ids: selection(ids) } })
  })
  router.get(room + '/forward/:id', (req, res) => respond(req, res, 'forwarded', { id: parseId(req.params.id) }))
  router.post(room + '/assist', (req, res) => {
    const { share, clientId } = req.body ?? {}
    check(typeof share === 'boolean' && typeof clientId === 'string' && /^[a-f0-9]{32}$/.test(clientId), '远程协助邀请无效')
    return respond(req, res, 'send', {
      share, clientId, text: share ? '[远程协助] 邀请你查看我的屏幕' : '[远程协助] 请求查看你的屏幕',
    })
  })
  router.get(room + '/assist/:id', (req, res) => {
    res.set('Cache-Control', 'no-store')
    return respond(req, res, 'assistStatus', { id: parseId(req.params.id) })
  })
  router.post(room + '/assist/:id', (req, res) => {
    const { command, sdp } = req.body ?? {}
    if (command === 'ice') {
      const { candidates } = req.body
      check(Array.isArray(candidates) && candidates.length > 0 && candidates.length <= 32, '共享网络地址数量无效')
      const batch = candidates.map(item => {
        const { candidate, sdpMLineIndex } = item ?? {}
        check(Number.isInteger(sdpMLineIndex) && sdpMLineIndex >= 0 && sdpMLineIndex < 2 &&
          typeof candidate === 'string' && candidate.length <= 1024 && !/[\r\n\0]/.test(candidate) &&
          /^candidate:[!-~]+ [12] (?:udp|tcp) \d+ [!-~]+ \d+ typ (?:host|srflx|prflx|relay)(?: [ -~]+)?$/i.test(candidate),
        '共享网络地址无效')
        return { candidate, sdpMLineIndex }
      })
      return respond(req, res, 'assist', { id: parseId(req.params.id), command, candidates: batch })
    }
    check(['accept', 'decline', 'cancel', 'offer', 'answer', 'connected', 'end'].includes(command), '远程协助操作无效')
    if (command === 'offer' || command === 'answer') {
      check(typeof sdp === 'string' && sdp.length <= 65536 && /^v=0\r?\n/.test(sdp) &&
        /^m=video /m.test(sdp) && !/^m=audio /m.test(sdp) && !sdp.includes('\0'), '共享连接信息无效')
    }
    return respond(req, res, 'assist', { id: parseId(req.params.id), command, sdp })
  })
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
  router.get(room + '/changes', (req, res) => respond(req, res, 'changes', {
    since: req.query.since === '0' ? 0 : parseId(req.query.since),
  }))
  router.post(room + '/mark', (req, res) => {
    const { id, featured, todo } = req.body ?? {}
    check(validId(id), '消息编号不正确')
    check((typeof featured === 'boolean' && todo === undefined) ||
      (featured === undefined && ['todo', 'done', null].includes(todo)), '消息标记无效')
    return respond(req, res, 'mark', { id, mark: featured === undefined ? { todo } : { featured } })
  })
  for (const action of ['read', 'recall', 'delete']) {
    router.post(room + '/' + action, (req, res) => {
      check(validId(req.body?.id), '消息编号不正确')
      const todoVersion = action === 'read' ? req.body.todoVersion : undefined
      check(todoVersion === undefined || validId(todoVersion), '待办版本无效')
      return respond(req, res, action, { id: req.body.id, todoVersion })
    })
  }
}
