import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'
import express from 'express'
import { mountStepEvidence } from '../../api/http/step-evidence.mjs'
import { verifyUpload } from '../../api/workspace/step-evidence.mjs'
import { evidenceLimits, maskEvidenceLog } from '../../shared/step-evidence.mjs'
import { png } from '../fixtures/attachment-png.mjs'
import { fixtureStore } from '../fixtures/store.mjs'

const key = (n) => String(n).padStart(32, '0')
const path = '1/1/1/1'
const file = path + '/2/' + key(1)
const log = '超时\n连接失败'

async function fixture(t) {
  const store = fixtureStore()
  const cases = [{ id: 1, result: 0, code: 'E-1', title: '附件', module: '',
    source: { version: 1, steps: [{}, {}, {}] } }]
  const plans = [1, 2].map((id) => ({ id, name: '计划' + id, rev: 1, cases }))
  store.set('projects', [1, 2].map((id) => ({ id, name: '项目' + id, testPlans: plans })))
  const run = (rev, result, steps) => store.mutate({
    kind: 'testPlan', actor: 2, project: 1, action: 'execute', planId: 1, caseId: 1, rev, result,
    stepResults: steps?.map((result) => ({ actual: '', result })),
  })
  run(1, 4, [1, 4, 0])
  const app = express()
  const members = store.getMembers()
  members[3].role = '观察员'
  members[4].projects = [2]
  app.use((req, _res, next) => {
    req.sibActor = members[Number(req.get('X-Sib-Actor')) - 1]
    next()
  })
  const accounts = { current: (req) => req.sibActor }
  mountStepEvidence(app, store, accounts)
  app.use((err, _req, res, _next) => res.status(err.status ?? 500).json({ message: err.message }))
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    server.closeAllConnections()
    store.close()
  })
  const request = (url, method = 'GET', actor = 2, body) =>
    fetch('http://127.0.0.1:' + server.address().port + '/api/step-evidence/' + url, {
      method, headers: { 'X-Sib-Actor': String(actor), 'Content-Type': 'application/octet-stream' }, body,
    })
  const post = (url, body = log, actor) => request(url, 'POST', actor, body)
  const rows = () => store.db.prepare('SELECT * FROM step_evidence').all()
  return { accounts, request, post, run, rows }
}

test('step evidence stays scoped to actual history positions, including after reset and retry', async (t) => {
  const { request, post, run, rows } = await fixture(t)
  assert.equal((await post(file, png)).status, 201)
  assert.equal((await post(file, png)).status, 201)
  assert.equal((await post(file, log)).status, 409)
  assert.equal((await post(file, png, 3)).status, 409)
  assert.equal((await post(path + '/0/' + key(2))).status, 201)
  run(2, 0)
  run(3, 4)
  const { files } = await (await request(path)).json()
  assert.equal(files.length, 2)
  assert.ok(files.every((f) => !('data' in f) && !('sha256' in f) && f.canDelete))
  assert.equal(files.find((f) => f.step === 2).type, 'image/png')
  assert.equal(rows().length, 2)
  assert.deepEqual((await (await request('1/1/1/3')).json()).files, [])
  for (const suffix of ['2/1/1/1/2', '1/2/1/1/2', '1/1/2/1/2', '1/1/1/2/0', '1/1/1/3/2',
    '1/1/1/1/3', '1/1/1/1/4']) {
    assert.equal((await post(suffix + '/' + key(3))).status, 404)
  }
  assert.equal((await request('1/1/1/1/1/' + key(1))).status, 404)
  const download = await request(file, 'GET', 4)
  assert.match(download.headers.get('content-disposition'), /^attachment;/)
  assert.equal(download.headers.get('x-content-type-options'), 'nosniff')
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), png)
  assert.equal((await request(file, 'DELETE', 3)).status, 403)
  assert.equal((await request(file, 'DELETE', 1)).status, 204)
  assert.equal((await request(file)).status, 404)
  assert.equal((await request(path + '/0/' + key(2), 'DELETE')).status, 204)
  assert.equal(rows().length, 0)
})

test('project, identity and collaboration are rechecked after consuming the upload', async (t) => {
  const { request, post, accounts, rows } = await fixture(t)
  assert.equal((await request(path, 'GET', 5)).status, 403)
  assert.equal((await request(file, 'GET', 5)).status, 403)
  assert.equal((await post(file, log, 4)).status, 403)
  for (const [change, status] of [[{ role: '观察员' }, 403], [{ projects: [] }, 403], [{ id: 3 }, 401]]) {
    let checks = 0
    accounts.current = (req) => ++checks === 1 ? req.sibActor : { ...req.sibActor, ...change }
    assert.equal((await post(file)).status, status)
    assert.equal(checks, 2)
  }
  assert.equal(rows().length, 0)
})

test('common secrets require masking; binary, active and over-limit logs do not persist', async (t) => {
  const { request, post, rows } = await fixture(t)
  const raw = ['Authorization: Bearer ABC', 'Cookie: uid=ABC; id=ABC', 'access_token=ABC',
    '{"password": "ABC DEF"}', 'Api-Key: ABC', '13812345678', 'ABC@example.org',
    'Bearer ABC', 'eyJabc.def.ghi', 'secretKey: ABC', 'AccessKeyId=ABC', '密钥=ABC'].join('\n')
  const masked = maskEvidenceLog(raw)
  assert.doesNotMatch(masked, /ABC|13812345678|eyJabc/)
  assert.equal(maskEvidenceLog(masked), masked)
  const longLine = 'eyJ-'.repeat(evidenceLimits.log / 4)
  assert.equal(maskEvidenceLog(longLine), longLine)
  assert.equal((await post(file, raw)).status, 400)
  assert.equal((await post(file, Buffer.from([255, 0]))).status, 415)
  assert.equal((await post(file, '<svg onload="x"/>')).status, 415)
  assert.equal((await post(file, 'x'.repeat(evidenceLimits.log + 1))).status, 413)
  assert.equal(rows().length, 0)
  assert.equal((await post(file, masked)).status, 201)
  assert.equal(await (await request(file)).text(), masked)
})

test('one quota covers every step; idempotent retries still work at capacity', async (t) => {
  const { post, rows } = await fixture(t)
  for (let i = 1; i <= evidenceLimits.count; i++) {
    assert.equal((await post(path + '/' + (i % 2) + '/' + key(i))).status, 201)
  }
  assert.equal((await post(path + '/1/' + key(1))).status, 201)
  assert.equal((await post(path + '/2/' + key(100))).status, 413)
  assert.equal(rows().length, evidenceLimits.count)
  for (const full of [{ bytes: evidenceLimits.run }, { total: evidenceLimits.project }]) {
    assert.throws(() => verifyUpload(null, { size: 1 }, { count: 0, bytes: 0, total: 0, ...full }), { status: 413 })
  }
})
