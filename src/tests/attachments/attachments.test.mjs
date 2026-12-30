import assert from 'node:assert/strict'
import { once } from 'node:events'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { crc32 } from 'node:zlib'
import express from 'express'
import { mountAttachments } from '../../api/http/attachments.mjs'
import { png } from '../fixtures/attachment-png.mjs'

// 3 x 2 Chromium screenshot without the optional ICC profile.
const jpeg = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAACAAMDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAj/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AKpAB//Z',
  'base64',
)

async function fixture(t) {
  const app = express()
  const router = express.Router()
  const db = new DatabaseSync(':memory:')
  const members = [
    { id: 1, name: '管理员', role: '项目管理员' },
    { id: 2, name: '开发', role: '开发工程师', projects: [1] },
    { id: 3, name: '测试', role: '测试工程师', projects: [1] },
  ]
  db.exec('CREATE TABLE issues (id INTEGER PRIMARY KEY, data TEXT NOT NULL)')
  const saveIssue = (issue) =>
    db.prepare('INSERT OR REPLACE INTO issues VALUES (?,?)').run(issue.id, JSON.stringify(issue))
  for (const id of [8, 9]) saveIssue({ id, project: 1, title: '未修改', rev: 4, updated: 1, history: [] })
  const getIssue = (id) => {
    const row = db.prepare('SELECT data FROM issues WHERE id=?').get(id)
    return row && JSON.parse(row.data)
  }
  const state = { broadcasts: 0, fail: false, revoked: false }
  let inTransaction = false
  app.use('/team', router)
  router.use(express.json({ limit: '128kb' }))
  router.use((req, _res, next) => {
    req.sibActor = members.find((m) => m.id === Number(req.get('X-Sib-Actor') || req.query.actor))
    req.recheckAccess = () => {
      if (state.revoked && inTransaction) throw Object.assign(new Error('已撤权'), { status: 403 })
    }
    next()
  })
  mountAttachments(router, {
    db,
    getIssue,
    getMembers: () => members,
    saveIssue(issue) {
      saveIssue(issue)
      if (state.fail) throw Object.assign(new Error('写入失败'), { status: 409 })
    },
    transaction(fn) {
      db.exec('BEGIN IMMEDIATE')
      inTransaction = true
      try {
        const result = fn()
        db.exec('COMMIT')
        return result
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      } finally {
        inTransaction = false
      }
    },
    broadcast() {
      assert.equal(inTransaction, false)
      state.broadcasts++
    },
  })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    server.closeAllConnections()
    db.close()
  })
  const request = (path = '', actor = 2, method = 'GET', issue = 8, name, body, kind) =>
    fetch(`http://127.0.0.1:${server.address().port}/team/api/issues/${issue}/attachments${path}`, {
      method,
      headers: {
        ...(actor && { 'X-Sib-Actor': String(actor) }),
        ...(kind !== undefined && { 'X-Sib-Attachment-Kind': kind }),
        ...(name && {
          'X-Sib-Filename': encodeURIComponent(name),
          'Content-Type': 'application/octet-stream',
        }),
      },
      body,
    })
  const upload = (name, data, actor = 2, issue = 8) => request('', actor, 'POST', issue, name, data)
  const chart = (name, data, kind = 'current-output') => request('', 2, 'POST', 8, name, data, kind)
  const list = async (actor = 2) => (await (await request('', actor)).json()).attachments
  return { db, state, getIssue, request, upload, chart, list }
}

test('current output is explicit, shares quota and stays scoped to its issue and uploader', async (t) => {
  const { request, upload, chart, list, getIssue } = await fixture(t)
  const name = '电流输出图-current-output.png'
  const general = await (await upload(name, png)).json()
  const output = await (await chart(name, png)).json()
  const second = await (await chart('波形.JPEG', jpeg)).json()
  assert.equal(general.kind, 'general')
  assert.equal(output.kind, 'current-output')
  assert.equal(output.name, general.name)
  assert.equal(second.kind, 'current-output')
  assert.equal(second.type, 'image/jpeg')
  assert.deepEqual(await list(), [general, output, second])
  assert.match(getIssue(8).history.at(-1).action, /上传了电流输出图/)
  assert.equal((await list(3))[1].canDelete, false)
  const item = '/' + output.id
  assert.equal((await request(item + '?preview=1', 2, 'GET', 9)).status, 404)
  assert.equal((await request(item, 1, 'DELETE', 9)).status, 404)
  assert.equal((await request(item, 3, 'DELETE')).status, 403)
  const preview = await request(item + '?preview=1', 3)
  assert.match(preview.headers.get('content-disposition'), /^inline/)
  assert.equal(preview.headers.get('x-content-type-options'), 'nosniff')
  assert.deepEqual(Buffer.from(await preview.arrayBuffer()), png)
  const { limits } = await (await request()).json()
  for (let i = 3; i < limits.count; i++) assert.equal((await upload('trace.log', 'ok')).status, 201)
  assert.equal((await chart(name, png)).status, 413)
  assert.equal((await request(item, 2, 'DELETE')).status, 204)
  assert.equal((await request(item)).status, 404)
  assert.deepEqual((await list()).slice(0, 2), [general, second])
  assert.match(getIssue(8).history.at(-1).action, /删除了电流输出图/)
  assert.equal(getIssue(8).rev, 4)
})

test('current output rejects non-images, disguised content and unknown kinds before any write', async (t) => {
  const { chart, state, getIssue, list } = await fixture(t)
  for (const [name, data, status] of [
    ['trace.txt', 'ordinary text', 415],
    ['trace.log', 'log', 415],
    ['trace.svg', '<svg/>', 415],
    ['trace.png', '<svg onload="alert(1)"/>', 400],
    ['trace.jpg', '<html>not a graph</html>', 400],
    ['trace.png', jpeg, 400],
    ['trace.jpg', jpeg.subarray(0, -2), 400],
    ['trace.png', Buffer.concat([png, Buffer.from('<script/>')]), 400],
  ]) assert.equal((await chart(name, data)).status, status, name)
  assert.equal((await chart('trace.png', png, 'unknown')).status, 400)
  assert.equal((await chart('trace.png', png, '')).status, 400)
  assert.equal(state.broadcasts, 0)
  assert.deepEqual(getIssue(8).history, [])
  assert.deepEqual(await list(), [])
})

test('attachment bytes stay out of issue snapshots, metadata and activity; downloads are inert', async (t) => {
  const { db, state, getIssue, upload, request, list } = await fixture(t)
  const log = Buffer.from('日志内容：连接超时\r\n\tat <anonymous>:2')
  for (const [name, data, type] of [
    ['界面 (1).PNG', png, 'image/png'],
    ["用户's.jpg", jpeg, 'image/jpeg'],
    ['后台.log', log, 'text/plain'],
  ]) {
    const result = await upload(name, data)
    assert.equal(result.status, 201, name)
    const file = await result.json()
    assert.equal(file.name, name)
    assert.equal(file.size, data.length)
    assert.equal(file.type, type)
    assert.equal(file.user, 2)
    assert.equal(file.canDelete, true)
    assert.equal(file.width, data === log ? null : 3)
    assert.equal(file.height, data === log ? null : 2)
    assert.equal('data' in file, false)
    assert.deepEqual((await list()).at(-1), file)
    const item = '/' + file.id
    const download = await request(item)
    assert.match(download.headers.get('content-disposition'), /^attachment; filename\*=UTF-8''/)
    assert.equal(download.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(download.headers.get('cache-control'), 'no-store')
    assert.match(download.headers.get('content-security-policy'), /sandbox/)
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), data)
    const preview = await request(item + '?preview=1&actor=3', null)
    assert.equal(preview.headers.get('content-type').split(';')[0], type)
    assert.match(preview.headers.get('content-disposition'), data === log ? /^attachment/ : /^inline/)
    assert.deepEqual(Buffer.from(await preview.arrayBuffer()), data)
    const issue = getIssue(8)
    assert.equal(issue.rev, 4)
    assert.equal(issue.title, '未修改')
    assert.deepEqual(issue.history.at(-1), {
      user: 2,
      time: issue.updated,
      action: '上传了附件「' + name + '」',
    })
    assert.equal(issue.updated, file.created)
  }
  assert.equal(state.broadcasts, 3)
  assert.equal(db.prepare("SELECT count(*) n FROM attachments WHERE typeof(data)='blob'").get().n, 3)
  assert.doesNotMatch(JSON.stringify(getIssue(8)), /日志内容|data|iVBOR/)
})

test('scope by issue and authenticated member; only uploader and admin can delete', async (t) => {
  const { state, request, getIssue, list, upload } = await fixture(t)
  assert.equal((await request('', null)).status, 401)
  assert.equal((await upload('a.txt', 'test', 999)).status, 401)
  assert.equal((await upload('a.txt', 'test', 2, 999)).status, 404)
  const { id } = await (await upload('a.txt', 'valid')).json()
  const path = '/' + id
  assert.equal((await list(3))[0].canDelete, false)
  assert.equal((await list(1))[0].canDelete, true)
  assert.equal((await request(path, null)).status, 401)
  assert.equal((await request(path, 1, 'GET', 9)).status, 404)
  assert.equal((await request(path, 1, 'DELETE', 9)).status, 404)
  assert.equal((await request(path + '?actor=1', 3, 'DELETE')).status, 403)
  assert.equal(state.broadcasts, 1)
  assert.equal((await request(path, 1, 'DELETE')).status, 204)
  assert.equal((await request(path, 2)).status, 404)
  assert.equal((await request(path, 2, 'DELETE')).status, 404)
  const issue = getIssue(8)
  assert.equal(issue.history.length, 2)
  assert.deepEqual(issue.history[1], { user: 1, time: issue.updated, action: '删除了附件「a.txt」' })
  const second = await (await upload('b.txt', 'valid')).json()
  assert.notEqual(id, second.id)
  assert.equal((await request('/' + second.id, 2, 'DELETE')).status, 204)
  assert.equal(state.broadcasts, 4)
  assert.deepEqual(await list(), [])
})

test('invalid names, active markup, binary text, truncated or oversized images cannot be stored', async (t) => {
  const { state, upload, list, getIssue } = await fixture(t)
  const oversized = Buffer.from(png)
  oversized.writeUInt32BE(9000, 16)
  oversized.writeUInt32BE(crc32(oversized.subarray(12, 29)), 29)
  const broken = Buffer.from(png)
  broken[41] = 0
  broken.writeUInt32BE(crc32(broken.subarray(37, 59)), 59)
  const massiveJpeg = Buffer.from(jpeg)
  massiveJpeg.writeUInt32BE(0x20002000, massiveJpeg.indexOf(Buffer.from([255, 192])) + 5)
  for (const [name, data, status] of [
    ['../x.log', 'abc', 400],
    ['bad\r\nname.txt', 'abc', 400],
    ['nul.txt', 'abc', 400],
    ['secret.html', 'abc', 415],
    ['doc.svg', png, 415],
    ['a.log', '<!DOCTYPE html>', 415],
    ['a.txt', '<sVg onload="alert(1)"/>', 415],
    ['a.log', 'error\n<script>x</script>', 415],
    ['a.log', '<h1>标题</h1>', 415],
    ['a.txt', 'trace <span onclick=x()>', 415],
    ['a.txt', Buffer.from([255, 128]), 415],
    ['a.txt', 'txt\x00', 415],
    ['a.png', jpeg, 400],
    ['a.jpeg', png, 400],
    ['a.png', png.subarray(0, -1), 400],
    ['a.png', Buffer.concat([png, Buffer.from('outside')]), 400],
    ['a.png', broken, 400],
    ['a.jpg', jpeg.subarray(0, -2), 400],
    ['a.png', oversized, 413],
    ['a.jpg', massiveJpeg, 413],
    ['a.log', Buffer.alloc(5 * 1024 * 1024 + 1, 65), 413],
  ]) {
    const response = await upload(name, data)
    assert.equal(response.status, status, name)
    assert.ok((await response.json()).message)
  }
  assert.equal((await upload('empty.txt', '')).ok, false)
  assert.equal(state.broadcasts, 0)
  assert.deepEqual(getIssue(8).history, [])
  assert.deepEqual(await list(), [])
})

test('quota checks include concurrent uploads and release space on delete', async (t) => {
  const { state, upload, list, request } = await fixture(t)
  const { limits } = await (await request()).json()
  const chunk = Buffer.alloc(limits.file, 65)
  for (let n = 0; n < limits.total / limits.file; n++)
    assert.equal((await upload(n + '.txt', chunk)).status, 201)
  assert.equal((await upload('full.log', 'test')).status, 413)
  await request('/1', 2, 'DELETE')
  const pending = Array.from({ length: limits.count }, (_, n) => upload(n + '.png', png))
  const responses = await Promise.all(pending)
  assert.equal((await list()).length, limits.count)
  assert.equal(responses.filter((r) => r.status === 413).length, 3)
  assert.equal(state.broadcasts, limits.count + 2)
})

test('the file and its history entry roll back together, with no spurious broadcast', async (t) => {
  const { state, upload, list, request, getIssue } = await fixture(t)
  state.revoked = true
  assert.equal((await upload('a.png', png)).status, 403)
  state.revoked = false
  state.fail = true
  assert.equal((await upload('a.txt', 'test')).status, 409)
  assert.deepEqual(await list(), [])
  assert.equal(state.broadcasts, 0)
  state.fail = false
  const file = await (await upload('a.txt', 'ok')).json()
  state.revoked = true
  assert.equal((await request('/' + file.id, 2, 'DELETE')).status, 403)
  state.revoked = false
  state.fail = true
  assert.equal((await request('/' + file.id, 2, 'DELETE')).status, 409)
  assert.deepEqual(await list(), [file])
  assert.equal(getIssue(8).history.length, 1)
  assert.equal(state.broadcasts, 1)
})
