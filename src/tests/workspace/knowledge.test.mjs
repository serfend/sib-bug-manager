import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { openStore } from '../../api/store.mjs'
import { openTeamPostgres } from '../../api/postgres/store.mjs'
import { directorySources } from '../../api/postgres/transfer.mjs'
import { sqliteAccounts } from '../../api/sqlite/sqlite-accounts.mjs'
import { sqliteModel } from '../../api/sqlite/model.mjs'
import { createModelService } from '../../api/workspace/model.mjs'
import { evidenceFor, validateArticle } from '../../api/workspace/knowledge-evidence.mjs'
import { committedChange } from '../../api/sync/workspace-sync.mjs'
import { isolated, temporaryCluster } from '../fixtures/postgres-cluster.mjs'

async function contract(store) {
  const accounts = store.accounts ?? sqliteAccounts(store)
  const storage = store.model ?? sqliteModel(store, accounts)
  const expires = Date.now() + 60000
  const register = (login, options) => accounts.register({
    login, name: login, salt: 'test', hash: Buffer.from('test'), ...options,
  }, { digest: login, previous: '', expires })
  const actor = await register('owner', { first: true, project: '设备' })
  await accounts.createInvite('owner', { code: 'invite', project: 1, role: '观察员', expires })
  const viewer = await register('reader', { code: 'invite' })
  const write = async input => store.mutate({ project: 1, actor, ...input }, 'owner')
  const note = { kind: 'knowledge', action: 'save', title: ' 校准数据异常 ', detail: '先验证冷启动', rev: 0 }
  assert.deepEqual(committedChange(note), { directory: true })
  await assert.rejects(async () => store.mutate({ ...note, actor: viewer, project: 1 }, 'reader'), { status: 403 })
  await assert.rejects(write({ ...note, detail: '' }), { status: 400 })
  const id = await write(note)
  await assert.rejects(write(note), { status: 409 })
  await assert.rejects(write({ ...note, rev: 1 }), { status: 409 })
  await write({ ...note, id, rev: 1, detail: '经验正文' })
  const other = await write({ kind: 'project', name: '其他项目' })
  await write({ ...note, project: other, title: '其他项目的经验' })
  const hidden = await write({ kind: 'create', project: other, fields: { title: '其他项目缺陷' } })
  const issue = await write({ kind: 'create', fields: { title: '校准数据重启后丢失', description: '保密内容' } })
  const reader = await accounts.current('reader')
  const owner = await accounts.current('owner')
  const visible = await store.snapshot(reader, 'reader')
  assert.equal(visible.projects.length, 1)
  const catalog = visible.projects[0].knowledge
  assert.equal(catalog.items[0].detail, '经验正文')
  assert.equal(catalog.items[0].title, '校准数据异常')
  if (store.db) {
    const table = directorySources(store.db).find(row => row.name === 'projects')
    assert.deepEqual(JSON.parse(table.rows()[0].knowledge), catalog)
  }

  const requests = []
  let response
  const model = createModelService(storage, Buffer.alloc(32, 1), async (url, options) => {
    requests.push({ url, ...options })
    if (response instanceof Error) throw response
    return Response.json({ choices: [{ message: { content: JSON.stringify(response) } }] })
  })
  const code = 'SIB-' + issue
  const query = { project: 1, actor, title: '校准值丢失', kind: 'complaint', codes: [code, 'KB-1', 'SIB-' + hidden] }
  const analyze = () => model.analyze(owner, 'owner', query, new AbortController().signal)
  assert.deepEqual(await analyze(), { mode: 'local' })
  assert.equal(requests.length, 0)
  const input = { ...await model.settings(), enabled: true, endpoint: 'https://model.test/v1/chat/completions',
    model: 'test-model', apiKey: 'private-api-key', limit: 1 }
  await assert.rejects(model.save('reader', input), { status: 403 })
  await assert.rejects(model.save('owner', { ...input, endpoint: 'http://test.invalid' }), { status: 400 })
  const saved = await model.save('owner', input)
  assert.equal(saved.hasKey, true)
  assert.doesNotMatch(JSON.stringify([saved, await storage.config(), await store.snapshot(owner, 'owner')]), /private-api-key/)
  assert.equal(saved.credential, undefined)
  await assert.rejects(model.save('owner', input), { status: 409 })
  await assert.rejects(model.test({ ...saved, endpoint: 'https://other.test', apiKey: '' }), { status: 400 })
  await assert.rejects(model.analyze(reader, 'reader', { ...query, actor: viewer }), { status: 403 })
  assert.equal(requests.length, 0)
  response = { matches: [
    { code: 'SIB-' + hidden, score: 100, reason: '跨项目' },
    { code, score: 105, reason: '超范围' },
    { code, score: 95, reason: '相同现象' },
    { code, score: 96, reason: '重复项' },
    { code: 'KB-1', score: 91, reason: '经验' },
  ], advice: '核对复现条件' }
  assert.deepEqual((await analyze()).matches, [{ code, score: 95, reason: '相同现象' }])
  assert.equal(requests[0].url, input.endpoint)
  assert.equal(requests[0].headers.Authorization, 'Bearer private-api-key')
  assert.equal(JSON.parse(requests[0].body).reasoning_effort, undefined)
  for (const reasoningEffort of ['   ', 'x\nhigh', 'x'.repeat(129), 1, null]) {
    await assert.rejects(model.save('owner', { ...saved, apiKey: '', reasoningEffort }), { status: 400 })
  }
  await model.test({ ...saved, apiKey: '', reasoningEffort: 'auto', customEffort: true }, new AbortController().signal)
  assert.equal(JSON.parse(requests.at(-1).body).reasoning_effort, 'auto')
  assert.match(requests[0].body, /校准数据异常/)
  assert.doesNotMatch(requests[0].body, /其他项目|保密内容|经验正文|private-api-key/)
  for (response of [{}, Error('private-api-key'), new DOMException('timed out', 'TimeoutError')]) {
    assert.deepEqual(await analyze(), { mode: 'unavailable' })
  }
  const cleared = await model.save('owner', { ...saved, apiKey: '', clearKey: true })
  assert.equal(cleared.hasKey, false)
  await write({ kind: 'knowledge', action: 'remove', rev: 2, id })
  assert.equal((await store.snapshot(reader, 'reader')).projects[0].knowledge.items.length, 0)
  assert.notEqual(await write({ ...note, rev: 3 }), id)
  const status = () => model.knowledge.list(1, false)
  async function waitUntil(ready) {
    for (let n = 0; n < 100; n++) {
      const state = await status()
      if (ready(state)) return state
      await delay(50)
    }
    assert.fail('知识库未按预期更新：' + JSON.stringify(await status()))
  }
  const fields = { title: '开机温度异常', detail: '断电恢复后温度偏差', date: '2026-12-28', owner: actor,
    subject: '客户名称不应外发', reference: '1234', status: '待处理' }
  const source = await write({ kind: 'defectSource', type: 'complaint', action: 'create', fields })
  await write({ kind: 'defectSource', action: 'edit', id: source, rev: 1, fields: { ...fields, status: '跟进中' } })
  await write({ kind: 'edit', targets: [{ id: issue, rev: 1 }], fields: {
    state: 1, sourceLink: { id: source, action: 'link', project: 1 },
  }, flowNote: '已安排复现' })
  const article = { keywords: ['掉电恢复'], summary: { text: '校准偏差', refs: ['E2'] } }
  response = article
  model.knowledge.start()
  try {
    const before = requests.length
    const next = await model.save('owner', { ...cleared, apiKey: '', autoKnowledge: true, reasoningEffort: '  深度分析 V2  ' })
    assert.equal(next.customEffort, true)
    assert.equal((await model.settings()).reasoningEffort, '深度分析 V2')
    const initial = await waitUntil(state => state.ready === 2)
    assert.equal(initial.items[code].sections.summary.text, '校准偏差')
    assert.equal(initial.items['CS-001'].evidence[0].code, 'CS-001')
    const calls = requests.slice(before).map(r => JSON.parse(r.body))
    assert.ok(calls.every(r => r.reasoning_effort === '深度分析 V2'))
    const queryFor = id => calls.map(call => JSON.parse(call.messages[1].content)).find(q => q.code === id)
    const detail = JSON.stringify(queryFor(code))
    assert.match(detail, /保密内容/)
    assert.match(detail, /已安排复现/)
    assert.match(detail, /待处理 → 跟进中/)
    assert.doesNotMatch(detail, /客户名称不应外发|其他项目/)
    await write({ kind: 'comment', targets: [{ id: issue }], text: '已定位到写入时机，联络 test@example.com' })
    assert.equal((await status()).ready, 0)
    response = { ...article, cause: { text: '编造的结论', refs: ['E999'] } }
    model.knowledge.wake(true)
    const failed = await waitUntil(state => state.failed === 2)
    assert.equal(failed.items[code].stale, true)
    assert.equal(failed.items[code].sections.cause, undefined)
    assert.match(requests.at(-1).body, /已定位到写入时机/)
    assert.doesNotMatch(requests.at(-1).body, /test@example.com/)
    response = { ...article, summary: { text: '更新后的摘要', refs: ['E2'] } }
    await model.knowledge.retry(1)
    const updated = await waitUntil(state => state.ready === 2)
    assert.equal(updated.items[code].sections.summary.text, '更新后的摘要')
    const same = (await storage.documents(1))[0]
    assert.equal(await storage.claim(same), undefined)
    response = { matches: [], advice: '检查写入时机' }
    assert.equal((await analyze()).mode, 'model')
    assert.equal(JSON.parse(requests.at(-1).body).reasoning_effort, '深度分析 V2')
    assert.match(requests.at(-1).body, /更新后的摘要/)
    assert.doesNotMatch(requests.at(-1).body, /其他项目/)
    await model.save('owner', { ...next, apiKey: '', autoKnowledge: false })
    await analyze()
    assert.doesNotMatch(requests.at(-1).body, /更新后的摘要|保密内容|已定位到写入时机/)
  } finally {
    await model.knowledge.close()
  }
}

test('SQLite: scoped knowledge, credential isolation and model validation', async t => {
  const store = openStore(':memory:')
  t.after(() => store.close())
  await contract(store)
})

test('PostgreSQL: scoped knowledge, credential isolation and model validation', isolated, async t => {
  const { url } = await temporaryCluster(t)
  const store = await openTeamPostgres(url)
  try { await contract(store) } finally { await store.close() }
})

test('long discussions keep prior source passages, never synthetic conclusions or removed evidence', () => {
  const task = { project: 1, code: 'SIB-1', ids: [1], sources: [] }
  const issue = { id: 1, project: 1, state: 1, created: 1, updated: 2, title: '异常重启', description: '重复出现',
    history: [{ time: 1, action: '创建了缺陷' }, { time: 2, text: '早期关键日志' }] }
  const first = evidenceFor(task, [issue])
  const draft = { summary: { text: '模型自己的推断', refs: ['E3'] }, keywords: ['重启'] }
  assert.throws(() => validateArticle({ ...draft, verification: { text: '已验证', refs: ['E1'] } }, first))
  const saved = validateArticle(draft, first)
  for (let i = 0; i < 80; i++) issue.history.push({ time: i + 3, text: '新评论' + i + '内容'.repeat(500) })
  const next = evidenceFor(task, [issue], saved.evidence)
  assert.equal(next.partial, true)
  assert.match(JSON.stringify(next), /早期关键日志/)
  assert.match(JSON.stringify(next), /新评论79/)
  assert.doesNotMatch(JSON.stringify(next), /模型自己的推断/)
  issue.history.splice(1, 1)
  assert.doesNotMatch(JSON.stringify(evidenceFor(task, [issue], saved.evidence)), /早期关键日志/)
})

test('document leases serialize writers and reject late work after a newer generation', async t => {
  const store = openStore(':memory:')
  t.after(() => store.close())
  const docs = sqliteModel(store, sqliteAccounts(store))
  const old = { project: 1, code: 'SIB-1', version: '1', previous: '' }
  const lease = await docs.claim(old)
  assert.equal(await docs.claim(old), undefined)
  await docs.finish(old, lease.token, { updated: 1 })
  const latest = { ...old, version: '2', previous: '1' }
  const second = await docs.claim(latest)
  assert.equal(await docs.finish(old, lease.token, { updated: 0 }), undefined)
  await docs.finish(latest, second.token, { updated: 2 })
  assert.equal(await docs.claim(old), undefined)
})
