import { randomUUID } from 'node:crypto'
import express from 'express'
import { toolChunkSize, toolDirectLimit, toolFormOverhead, toolLimits, toolLinkError } from '../../shared/team-tools.mjs'
import { sqliteTools } from '../sqlite/team-tools.mjs'
import { checkToolAccess, checkToolFile } from '../workspace/team-tools.mjs'
import { check } from '../workspace/workspace-rules.mjs'

function version(value) {
  const rev = Number(value)
  check(Number.isSafeInteger(rev) && rev > 0, '请刷新工具列表后重试', 409)
  return rev
}

// Older proxies may reject a multipart request before it reaches the service.
// Keep partial files private to the session and router; only the final POST can publish.
function stagedUploads() {
  const pending = new Map()
  function get(id, req) {
    const entry = pending.get(id)
    check(entry && entry.session === req.sibSession, '分片上传已失效，请重新上传', 409)
    return entry
  }
  function append(req, res) {
    const size = Number(req.query.size)
    const offset = Number(req.params.offset)
    check(Number.isSafeInteger(size) && size > toolDirectLimit && size <= toolLimits.file, '工具大小不正确')
    check(Buffer.isBuffer(req.body) && req.body.length === Math.min(toolChunkSize, size - offset), '分片大小不正确')
    let id = req.query.upload
    if (!id && offset === 0) {
      check(pending.size < 4, '同时上传的工具过多，请稍后重试', 429)
      id = randomUUID()
      pending.set(id, { session: req.sibSession, size, received: 0, parts: [] })
    }
    const entry = get(id, req)
    check(entry.size === size && offset === entry.received && offset < size, '分片顺序不正确，请重新上传', 409)
    entry.parts.push(req.body)
    entry.received += req.body.length
    clearTimeout(entry.timer)
    entry.timer = setTimeout(() => pending.delete(id), 120000).unref()
    res.json({ upload: id })
  }
  function take(id, req) {
    const entry = get(id, req)
    check(entry.received === entry.size, '文件上传不完整，请重新上传', 409)
    clearTimeout(entry.timer)
    pending.delete(id)
    return Buffer.concat(entry.parts, entry.size)
  }
  return { append, take }
}

async function upload(req, staged) {
  check(Buffer.isBuffer(req.body), '请选择工具文件')
  let form
  try {
    const headers = { 'Content-Type': req.get('Content-Type') }
    form = await new Response(req.body, { headers }).formData()
  } catch {
    throw Object.assign(Error('工具上传格式不正确'), { status: 400 })
  }
  function field(key, label) {
    const raw = form.get(key) ?? ''
    check(typeof raw === 'string', label + '格式不正确')
    const value = raw.replace(/\r\n?/g, '\n').trim()
    const singleLine = key === 'description' ? value.replaceAll('\n', '') : value
    check(value.length <= toolLimits[key] && !/[\p{Cc}\p{Cf}]/u.test(singleLine),
      label + '格式不正确，最多 ' + toolLimits[key] + ' 个字符')
    return value
  }
  const title = field('title', '工具名称')
  check(title, '请输入工具名称')
  const details = {
    title, version: field('version', '版本'), description: field('description', '说明'),
    rev: req.params.id ? version(form.get('rev')) : 0,
  }
  const file = form.get('file')
  if (form.has('url')) {
    check(form.getAll('url').length === 1 && !form.has('file') && !form.has('upload') && !form.has('filename'),
      '工具文件和链接只能选择一种')
    const url = field('url', '工具链接')
    const error = toolLinkError(url)
    check(!error, error)
    return { ...details, url }
  }
  if (form.has('upload')) {
    const filename = form.get('filename')
    check(!file && typeof filename === 'string', '工具上传格式不正确')
    const data = staged.take(form.get('upload'), req)
    checkToolFile(filename, data)
    return { ...details, data, filename }
  }
  if (file == null && req.params.id) return details
  check(file instanceof File && form.getAll('file').length === 1, '请选择一个工具文件')
  const data = Buffer.from(await file.arrayBuffer())
  checkToolFile(file.name, data)
  return { ...details, data, filename: file.name }
}

export function mountTeamTools(router, store, accounts) {
  const run = store.teamTools ?? sqliteTools(store, accounts)
  const staged = stagedUploads()
  const path = '/api/tools'
  const item = path + '/:id'
  router.use(path, (req, _res, next) => {
    const actor = req.sibActor.id
    check(req.get('X-Sib-Actor') === String(actor), '请确认当前账号', 409)
    req.toolContext = { actor, writing: ['POST', 'DELETE'].includes(req.method) }
    checkToolAccess(req.sibActor, req.toolContext)
    next()
  })
  router.get(path, async (req, res) => res.json(await run(req.toolContext, req)))
  router.get(item, async (req, res) => {
    const file = await run({ ...req.toolContext, id: req.params.id, rev: version(req.query.rev) }, req)
    check(file.filename, '此工具为链接，没有可下载的文件', 404)
    const name = encodeURIComponent(file.filename).replace(/['()*]/g, (s) => '%' + s.charCodeAt(0).toString(16))
    res.set({
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': "attachment; filename*=UTF-8''" + name,
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
    })
    res.end(file.data)
  })
  router.post(path + '/uploads/:offset', express.raw({
    type: 'application/octet-stream', limit: toolChunkSize, inflate: false,
  }), staged.append)
  router.post([path, item], express.raw({
    type: 'multipart/form-data', limit: toolLimits.file + toolFormOverhead, inflate: false,
  }), async (req, res) => {
    const input = { ...req.toolContext, id: req.params.id, ...await upload(req, staged) }
    const tool = await run(input, req)
    req.sibResult = tool.id
    res.status(input.id ? 200 : 201).json(tool)
  })
  router.delete(item, async (req, res) => {
    await run({ ...req.toolContext, id: req.params.id, remove: true, rev: version(req.query.rev) }, req)
    res.status(204).end()
  })
}
