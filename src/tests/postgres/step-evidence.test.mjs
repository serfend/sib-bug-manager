import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { openTeamPostgres } from '../../api/postgres/store.mjs'
import { isolated, temporaryCluster } from '../fixtures/postgres-cluster.mjs'

test('PG step evidence serializes quotas and rechecks membership for every operation', isolated, async (t) => {
  const { url } = await temporaryCluster(t)
  const store = await openTeamPostgres(url)
  try {
    const { accounts, stepEvidence } = store
    const expires = Date.now() + 60000
    const register = (login, fields) => accounts.register({
      login, name: login, salt: 'test', hash: Buffer.from('test'), ...fields,
    }, { digest: login, previous: '', expires })
    const admin = await register('admin', { first: true, project: '执行附件' })
    await accounts.createInvite('admin', { code: 'join', role: '测试工程师', project: 1, expires })
    const actor = await register('member', { code: 'join' })
    const save = (input) => store.mutate({ actor: admin, kind: 'testPlan', project: 1, ...input }, 'admin')
    const planId = await save({ action: 'create', name: '执行验证' })
    const id = await save({ kind: 'testLibrary', action: 'save', fields: {
      code: 'E-1', module: '', title: '登录', maintainer: admin, caseType: '功能测试',
      importance: 1, automated: false, precondition: '', notes: '',
      steps: [{ description: '登录', expected: '成功' }],
    } })
    await save({ kind: 'testLibrary', action: 'plan', planId, rev: 1, items: [{ id, version: 1 }] })
    await save({ action: 'execute', planId, rev: 2, caseId: 1, result: 4, stepResults: [{ result: 4, actual: '' }] })
    const ctx = { actor, session: 'member', project: 1, plan: planId, caseId: 1, run: 1, step: 1, id: 'a'.repeat(32) }
    const data = Buffer.from('脱敏后日志')
    const file = { id: ctx.id, user: actor, step: 1, type: 'text/plain', size: data.length, data,
      created: Date.now(), sha256: createHash('sha256').update(data).digest('hex') }
    await stepEvidence(ctx, 'prepare')
    await stepEvidence(ctx, 'upload', file)
    await save({ action: 'execute', planId, rev: 3, caseId: 1, result: 0 })
    const results = await Promise.allSettled(Array.from({ length: 12 }, (_, i) => {
      const id = String(i).padStart(32, '0')
      return stepEvidence({ ...ctx, id }, 'upload', { ...file, id })
    }))
    assert.equal(results.filter((item) => item.status === 'fulfilled').length, 9)
    for (const item of results) if (item.status === 'rejected') assert.equal(item.reason.status, 413)
    await stepEvidence(ctx, 'upload', file)
    assert.equal((await stepEvidence(ctx, 'list')).files.length, 10)
    assert.deepEqual((await stepEvidence(ctx, 'download')).data, data)
    await assert.rejects(stepEvidence({ ...ctx, run: 2 }, 'list'), { status: 404 })
    await assert.rejects(stepEvidence({ ...ctx, step: 0 }, 'download'), { status: 404 })
    await accounts.changeMember('admin', () => ({ id: actor, role: '观察员', projects: [1] }))
    await assert.rejects(stepEvidence(ctx, 'upload', file), { status: 403 })
    await assert.rejects(stepEvidence(ctx, 'remove'), { status: 403 })
    const other = await store.mutate({ actor: admin, kind: 'project', name: '另一项目' }, 'admin')
    await accounts.changeMember('admin', () => ({ id: actor, role: '测试工程师', projects: [other] }))
    await assert.rejects(stepEvidence(ctx, 'download'), { status: 403 })
    await accounts.changeMember('admin', () => ({ id: actor, role: '测试工程师', projects: [] }))
    await assert.rejects(stepEvidence(ctx, 'download'), { status: 401 })
    const manager = { ...ctx, actor: admin, session: 'admin' }
    await stepEvidence(manager, 'remove')
    await assert.rejects(stepEvidence(manager, 'download'), { status: 404 })
  } finally {
    await store.close()
  }
})
