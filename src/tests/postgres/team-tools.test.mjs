import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { startService } from '../../api/service.mjs'
import { migrateTeam } from '../../api/postgres/import.mjs'
import { toolChange } from '../../api/workspace/team-tools.mjs'
import { toolChunkSize, toolFileError, toolLimits } from '../../shared/team-tools.mjs'
import { isolated, temporaryCluster } from '../fixtures/postgres-cluster.mjs'

async function exercise(t, teamPostgresUrl) {
  const app = await startService({ filename: ':memory:', port: 0, teamPostgresUrl })
  t.after(() => app.close())
  const url = app.url + '/team/api/'
  function client() {
    const headers = {}
    async function call(path, status = 200, body, method = body ? 'POST' : 'GET') {
      const json = body && !(body instanceof FormData)
      const response = await fetch(url + path, {
        headers: { ...headers, ...(json && { 'Content-Type': 'application/json' }) }, method,
        body: json ? JSON.stringify(body) : body,
      })
      assert.equal(response.status, status, path + ' ' + method)
      return response
    }
    async function register(name, code) {
      const response = await call('auth/register', 200, { name, login: name, password: 'tool-test-12345', project: '甲', code })
      headers.cookie = response.headers.get('set-cookie').split(';')[0]
      headers['X-Sib-Actor'] = String((await response.json()).member)
    }
    return { call, register, headers }
  }
  function form(file, rev, title = '波形分析') {
    const input = new FormData()
    input.set('title', title)
    input.set('description', '串口日志解析\nWindows')
    input.set('version', rev ? '2.0' : '1.0')
    if (file) input.set('file', file)
    if (rev) input.set('rev', rev)
    return input
  }
  const admin = client()
  const viewer = client()
  await admin.call('tools', 401)
  await admin.register('admin')
  const { code } = await (await admin.call('admin/invites', 200, { role: '观察员', project: 1 })).json()
  await viewer.register('viewer', code)
  const original = new File(['时间,电流\n0,123'], '测量.csv')
  const replacement = new File(['{"current":22}'], '读取.json')
  await viewer.call('tools', 403, form(original))
  await admin.call('tools', 400, form())
  await admin.call('tools', 400, form(new File(['not a zip'], 'bad.zip')))
  await admin.call('tools', 400, form(new File(['bad'], 'bad.html')))
  await admin.call('tools', 400, form(original, undefined, '  '))
  await admin.call('tools', 400, form(original, undefined, 'a'.repeat(toolLimits.title + 1)))
  const tool = await (await admin.call('tools', 201, form(original))).json()
  assert.equal(tool.publisher, 'admin')
  assert.equal(tool.description, '串口日志解析\nWindows')
  assert.equal(tool.filename, original.name)
  assert.equal(tool.rev, 1)
  assert.equal('data' in tool, false)
  await admin.call('tools', 409, form(replacement))
  assert.deepEqual(await (await viewer.call('tools')).json(), [tool])
  const path = 'tools/' + tool.id
  const first = path + '?rev=1'
  const download = await viewer.call(first)
  assert.equal(download.headers.get('content-type'), 'application/octet-stream')
  assert.equal(download.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(download.headers.get('content-disposition'), "attachment; filename*=UTF-8''" + encodeURIComponent(original.name))
  assert.equal(await download.text(), await original.text())
  await viewer.call(first, 403, undefined, 'DELETE')
  await viewer.call(path, 403, form(replacement, 1))
  const edited = await (await admin.call(path, 200, form(undefined, 1, '波形工具'))).json()
  assert.equal(edited.title, '波形工具')
  assert.equal(edited.version, '2.0')
  assert.equal(await (await viewer.call(path + '?rev=2')).text(), await original.text())
  await viewer.call(first, 409)
  await admin.call(path, 409, form(replacement, 1))
  await admin.call(first, 409, undefined, 'DELETE')
  const latest = await (await admin.call(path, 200, form(replacement, 2))).json()
  assert.equal(latest.rev, 3)
  assert.equal(latest.size, replacement.size)
  assert.equal(latest.filename, replacement.name)
  assert.equal(await (await viewer.call(path + '?rev=3')).text(), await replacement.text())
  await admin.call(path + '?rev=3', 204, undefined, 'DELETE')
  await viewer.call(path + '?rev=3', 404)
  assert.deepEqual(await (await viewer.call('tools')).json(), [])

  // Never expose partial bytes or accept another session's parts, even for the same admin.
  const part = async (client, offset, data, status, id = '') => {
    const response = await fetch(url + 'tools/uploads/' + offset + '?size=' + (toolChunkSize + 3) + '&upload=' + id, {
      method: 'POST', headers: { ...client.headers, 'Content-Type': 'application/octet-stream' }, body: data,
    })
    assert.equal(response.status, status)
    return (await response.json()).upload
  }
  const head = Buffer.alloc(toolChunkSize)
  head.write('MZ')
  await part(viewer, 0, head, 403)
  const upload = await part(admin, 0, head, 200)
  const staged = form()
  staged.set('upload', upload)
  staged.set('filename', '测试.exe')
  await admin.call('tools', 409, staged)
  await part(admin, 0, head, 409, upload)
  const other = client()
  const login = await other.call('auth/login', 200, { login: 'admin', password: 'tool-test-12345' })
  other.headers.cookie = login.headers.get('set-cookie').split(';')[0]
  other.headers['X-Sib-Actor'] = admin.headers['X-Sib-Actor']
  await part(other, toolChunkSize, 'end', 409, upload)
  await part(admin, toolChunkSize, 'end', 200, upload)
  await other.call('tools', 409, staged)
  assert.deepEqual(await (await viewer.call('tools')).json(), [])
  const published = await (await admin.call('tools', 201, staged)).json()
  await admin.call('tools', 409, staged)
  const file = await viewer.call('tools/' + published.id + '?rev=1')
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), Buffer.concat([head, Buffer.from('end')]))
  const fake = await part(admin, 0, Buffer.alloc(toolChunkSize), 200)
  await part(admin, toolChunkSize, 'end', 200, fake)
  staged.set('upload', fake)
  await admin.call('tools', 400, staged)
  viewer.headers['X-Sib-Actor'] = admin.headers['X-Sib-Actor']
  await viewer.call('tools', 409)
}

test('tool publishing, version conflicts, member downloads and access checks (SQLite)', (t) => exercise(t))
test('tool publishing, version conflicts, member downloads and access checks (PostgreSQL)', isolated, async (t) =>
  exercise(t, (await temporaryCluster(t)).url))

async function savedTools(t) {
  const folder = await mkdtemp(join(tmpdir(), 'sib-tools-test-'))
  t.after(() => rm(folder, { recursive: true, force: true, maxRetries: 3 }))
  const filename = join(folder, 'team.sqlite')
  const app = await startService({ filename, port: 0 })
  try {
    const root = app.url + '/team/api/'
    const registered = await fetch(root + 'auth/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'admin', login: 'admin', password: 'tool-test-12345', project: '甲' }),
    })
    const { member } = await registered.json()
    const headers = { cookie: registered.headers.get('set-cookie').split(';')[0], 'X-Sib-Actor': String(member) }
    const body = new FormData()
    body.set('title', '工具包')
    body.set('file', new File(['sample'], 'example.txt'))
    const result = await fetch(root + 'tools', { method: 'POST', headers, body })
    assert.equal(result.status, 201)
    return { filename, headers, tool: await result.json() }
  } finally {
    await app.close()
  }
}

test('tool metadata and payload survive SQLite service restarts', async (t) => {
  const { filename, headers, tool } = await savedTools(t)
  const app = await startService({ filename, port: 0 })
  try {
    const url = app.url + '/team/api/tools'
    assert.deepEqual(await (await fetch(url, { headers })).json(), [tool])
    assert.equal(await (await fetch(url + '/' + tool.id + '?rev=1', { headers })).text(), 'sample')
  } finally {
    await app.close()
  }
})

test('SQLite to PostgreSQL transfer verifies tool metadata and payloads', isolated, async (t) => {
  const { filename } = await savedTools(t)
  const { url } = await temporaryCluster(t)
  const source = { filename: filename + '.team', url }
  const counts = await migrateTeam({ ...source, importing: true })
  assert.equal(counts.team_tools, 1)
  assert.deepEqual(await migrateTeam(source), counts)
})

test('tool name, file size and total quota checks account for file replacements', () => {
  for (const name of ['../a.zip', 'bad\u202etxt.exe', 'NUL.txt', 'noext', 'invalid.bat']) assert.ok(toolFileError(name, 3))
  assert.ok(toolFileError('test.zip', 0))
  assert.ok(toolFileError('test.zip', toolLimits.file + 1))
  assert.equal(toolFileError('test.zip', toolLimits.file), '')
  const actor = { name: 'admin' }
  const input = { title: '工具', filename: 'test.zip', data: { length: 1000 } }
  const rows = [{ id: 'a', size: toolLimits.total, rev: 1, title: '旧工具' }]
  assert.throws(() => toolChange(actor, input, rows), /总容量/)
  const { tool } = toolChange(actor, { ...input, id: 'a', rev: 1 }, rows)
  assert.equal(tool.size, 1000)
})
