import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { openTeamPostgres } from '../../api/postgres/store.mjs'
import { sqliteAccounts } from '../../api/sqlite/sqlite-accounts.mjs'
import { sqliteSyncSource } from '../../api/sqlite/sync-source.mjs'
import { openStore } from '../../api/store.mjs'
import { committedChange, createWorkspaceSync } from '../../api/sync/workspace-sync.mjs'
import { canManageProductModels } from '../../shared/permissions.mjs'
import { productModelsFor } from '../../shared/product-model.mjs'
import { isolated, temporaryCluster } from '../fixtures/postgres-cluster.mjs'
import { fixtureStore } from '../fixtures/store.mjs'

async function catalogContract(store) {
  const accounts = store.accounts ?? sqliteAccounts(store)
  const sync = createWorkspaceSync(store.sync ? null : sqliteSyncSource(store))
  const expires = Date.now() + 60_000
  async function register(login, options) {
    const id = await accounts.register({ ...options, name: login, login, salt: 'test', hash: Buffer.from('test') },
      { digest: login, previous: '', expires })
    const read = async (cursor) => store.sync ? store.sync(sync, { cursor }, login)
      : sync.read(await accounts.current(login), { cursor })
    const change = async (input) => {
      const mutation = { actor: id, project: 1, ...input }
      const result = await store.mutate(mutation, login)
      if (!store.sync) sync.record(committedChange(mutation, result))
      return result
    }
    return { id, read, change }
  }
  const owner = await register('owner', { first: true, project: 'A' })
  const second = await owner.change({ kind: 'project', name: 'B' })
  await accounts.createInvite('owner', { code: 'invite', project: 1, role: '开发工程师', expires })
  const peer = await register('peer', { code: 'invite' })
  const initial = await peer.read()
  const capability = (snapshot, id) => canManageProductModels(snapshot.members.find((m) => m.id === id))
  assert.deepEqual(productModelsFor(initial.projects[0]), ['GS1', 'GS3', 'ECO'])
  assert.equal(capability(await owner.read(), owner.id), true)
  assert.equal(capability(initial, owner.id), false)
  assert.equal(capability(initial, peer.id), false)

  const add = (name, project = 1) => owner.change({ kind: 'addProductModel', name, project })
  const create = (productModel) => ({ kind: 'create', fields: { title: '缺陷', productModel } })
  const manage = (previous, name) => ({ kind: 'manageProductModel', previous, name, action: name ? 'rename' : 'remove' })
  const forgery = { kind: 'addProductModel', name: 'A1', canAddProductModel: true, founder: peer.id }
  await assert.rejects(peer.change(forgery), { status: 403 })
  await assert.rejects(peer.change({ ...forgery, actor: owner.id }), (e) => [401, 409].includes(e.status))
  await assert.rejects(owner.change(create('A1')), { status: 400 })
  await assert.rejects(peer.change(create('A1')), { status: 400 })
  for (const name of [null, {}, '   ', 'A\nB', 'X'.repeat(65)]) await assert.rejects(add(name), { status: 400 })
  await assert.rejects(add('eco'), { status: 409 })
  await assert.rejects(owner.change(manage('GS1')), { status: 403 })
  await assert.rejects(add('A1', 999), { status: 404 })

  await Promise.all([add(' A1　'), add('A2'), add('Other', second)])
  const race = await Promise.allSettled([add('A3'), add(' A3 ')])
  assert.equal(race.filter((result) => result.status === 'fulfilled').length, 1)
  assert.equal(race.find((result) => result.status === 'rejected').reason.status, 409)
  const delta = await peer.read(initial.cursor)
  assert.equal(delta.type, 'delta')
  assert.deepEqual(delta.projects.map((p) => p.id), [1])
  assert.deepEqual(delta.projects[0].productModels.toSorted(), ['A1', 'A2', 'A3'])
  assert.equal(delta.issues, undefined)
  await assert.rejects(peer.change(create('Other')), { status: 400 })
  const id = await peer.change(create(' GS1 '))
  const other = await owner.change({ ...create('Other'), project: second })
  const edit = { kind: 'edit', targets: [{ id, rev: 1 }], fields: { productModel: 'A1' } }
  await assert.rejects(owner.change({ ...edit, targets: [...edit.targets, { id: other, rev: 1 }] }), { status: 400 })
  await peer.change(edit)
  await assert.rejects(peer.change(manage('A1')), { status: 403 })
  await owner.change(manage('A1', 'A4'))
  await assert.rejects(owner.change(manage('A1')), { status: 409 })
  await owner.change(manage('A4'))
  await assert.rejects(peer.change(create('A1')), { status: 400 })
  await peer.change({ ...edit, targets: [{ id, rev: 2 }], fields: { title: '保留历史型号', productModel: 'A1' } })
  const current = await peer.read()
  assert.equal(current.issues[0].productModel, 'A1')
  assert.deepEqual(current.projects[0].productModels.toSorted(), ['A2', 'A3'])

  await accounts.changeMember('owner', () => ({ id: peer.id, role: '项目管理员', projects: [1] }))
  assert.equal(capability(await peer.read(), peer.id), false)
  await assert.rejects(peer.change(forgery), { status: 403 })
  await assert.rejects(peer.change(manage('A2')), { status: 403 })
  await accounts.changeMember('peer', () => ({ id: owner.id, role: '开发工程师', projects: [1] }))
  assert.equal(capability(await owner.read(), owner.id), false)
  await assert.rejects(add('A5'), { status: 403 })
}

test('SQLite: only the current founding admin can maintain a scoped, synchronized product catalog', async (t) => {
  const store = openStore(':memory:')
  t.after(() => store.close())
  await catalogContract(store)
})

test('PostgreSQL: product catalog writes serialize and use the same permissions and sync contract', isolated, async (t) => {
  const { url } = await temporaryCluster(t)
  const store = await openTeamPostgres(url)
  try {
    await catalogContract(store)
  } finally {
    await store.close()
  }
})

test('SQLite v1 upgrade seeds each catalog once, without rewriting issues or reviving retired values', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'sib-models-'))
  const filename = join(root, 'legacy.sqlite')
  const legacy = fixtureStore(filename, 6)
  let current = legacy
  t.after(() => {
    if (current.db.isOpen !== false) current.close()
    rmSync(root, { recursive: true, force: true })
  })
  const models = [' A1 ', 'A2', 'A1', ' ', 'X'.repeat(65), 'GS1']
  for (const issue of legacy.snapshot().issues) legacy.saveIssue({ ...issue, productModel: models[issue.id - 1] })
  const before = legacy.snapshot().issues
  legacy.db.exec('PRAGMA user_version=1')
  legacy.close()
  current = openStore(filename)
  assert.deepEqual(current.snapshot().issues, before)
  assert.deepEqual(current.getProjects().map(productModelsFor), [
    ['GS1', 'GS3', 'ECO', 'A1'], ['GS1', 'GS3', 'ECO', 'A2'],
  ])
  current.mutate({ actor: 2, kind: 'create', project: 1, fields: { title: '可复用', productModel: 'A1' } })
  current.set('projects', current.getProjects().map((p) => ({ ...p, productModels: [] })))
  current.close()
  current = openStore(filename)
  assert.deepEqual(current.getProjects().map((p) => p.productModels), [[], []])
})
