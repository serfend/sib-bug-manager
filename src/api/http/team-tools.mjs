import express from 'express'
import { toolLimits } from '../../shared/team-tools.mjs'
import { sqliteTools } from '../sqlite/team-tools.mjs'
import { checkToolAccess, checkToolFile } from '../workspace/team-tools.mjs'
import { check } from '../workspace/workspace-rules.mjs'

function version(value) {
  const rev = Number(value)
  check(Number.isSafeInteger(rev) && rev > 0, '请刷新工具列表后重试', 409)
  return rev
}

async function upload(req) {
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
  if (file == null && req.params.id) return details
  check(file instanceof File && form.getAll('file').length === 1, '请选择一个工具文件')
  const data = Buffer.from(await file.arrayBuffer())
  checkToolFile(file.name, data)
  return { ...details, data, filename: file.name }
}

export function mountTeamTools(router, store, accounts) {
  const run = store.teamTools ?? sqliteTools(store, accounts)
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
  router.post([path, item], express.raw({
    type: 'multipart/form-data', limit: toolLimits.file + 16384, inflate: false,
  }), async (req, res) => {
    const input = { ...req.toolContext, id: req.params.id, ...await upload(req) }
    const tool = await run(input, req)
    res.status(input.id ? 200 : 201).json(tool)
  })
  router.delete(item, async (req, res) => {
    await run({ ...req.toolContext, id: req.params.id, remove: true, rev: version(req.query.rev) }, req)
    res.status(204).end()
  })
}
