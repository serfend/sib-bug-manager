import assert from 'node:assert/strict'
import test from 'node:test'
import { openStore } from '../../api/store.mjs'
import { sqliteAccounts } from '../../api/sqlite/sqlite-accounts.mjs'
import { openTeamPostgres } from '../../api/postgres/store.mjs'
import { directorySources } from '../../api/postgres/transfer.mjs'
import { defaultMenus, menuEntries, navigationMenus } from '../../shared/menu-catalog.mjs'
import { isolated, temporaryCluster } from '../fixtures/postgres-cluster.mjs'

async function contract(store) {
  const accounts = store.accounts ?? sqliteAccounts(store)
  const expires = Date.now() + 60000
  const register = (login, details) => accounts.register({ ...details, login, name: login, salt: 'test', hash: Buffer.from('test') },
    { digest: login, previous: '', expires })
  const actor = await register('owner', { first: true, project: 'A' })
  await accounts.createInvite('owner', { code: 'invite', project: 1, role: '开发工程师', expires })
  const member = await register('member', { code: 'invite' })
  const read = async (login = 'owner') => (await store.snapshot(await accounts.current(login), login)).menuCatalog
  let rev = 0
  async function write(change) {
    rev = await store.mutate({ kind: 'menu', actor, rev, ...change }, 'owner')
  }
  assert.equal(await read(), undefined)
  await assert.rejects(async () => store.mutate({ actor: member, kind: 'menu', rev, action: 'reset' }, 'member'), { status: 403 })
  await assert.rejects(async () => store.mutate({ actor: member, kind: 'menu', rev, action: 'disable',
    key: '项目概览', disabled: true }, 'member'), { status: 403 })
  await assert.rejects(write({ action: 'disable', key: '团队工具', disabled: 1 }), /禁用状态/)
  await assert.rejects(write({ action: 'visibility', key: '团队工具', hidden: 'false' }), /隐藏状态/)
  await write({ action: 'disable', key: '团队工具', disabled: true })
  for (const key of ['系统管理', '菜单管理']) {
    await write({ action: 'visibility', key, hidden: true })
    await write({ action: 'disable', key, disabled: true })
    const item = menuEntries(await read()).find(item => item.key === key)
    assert.equal(item.hidden, true)
    assert.equal(item.disabled, true)
    await assert.rejects(write({ action: 'save', key, label: '锁定' }), /固定菜单/)
  }
  await write({ action: 'recover' })
  const recovered = navigationMenus(await read())
  assert.equal(recovered.get('菜单管理').hidden, false)
  assert.equal(recovered.get('菜单管理').disabled, false)
  assert.equal(recovered.get('团队工具').disabled, true)
  await write({ action: 'disable', key: '缺陷跟踪', disabled: true })
  assert.equal(navigationMenus(await read('member')).get('设计变更管理').disabled, true)
  await write({ action: 'disable', key: '缺陷跟踪', disabled: false })
  assert.equal(navigationMenus(await read('member')).get('设计变更管理').disabled, false)
  await assert.rejects(write({ action: 'delete', key: '缺陷管理' }), /自定义菜单/)
  await assert.rejects(write({ action: 'move', key: '我的工作台', direction: -1 }), /当前分组/)
  await assert.rejects(write({ action: 'save', key: '业务管理', label: '项目成员' }), /已存在/)
  const link = { action: 'save', parent: '系统管理', label: '团队站点', url: 'https://example.org/guide' }
  await assert.rejects(write({ ...link, parent: 'constructor' }), /上级菜单/)
  await assert.rejects(write({ ...link, key: '项目设置' }), /内置菜单/)
  for (const url of ['javascript:alert(1)', 'https://user:secret@example.org', 'file:///a']) {
    await assert.rejects(write({ ...link, url }), /HTTPS/)
  }
  await write(link)
  const key = (await read()).items.find(item => item.url)?.key
  assert.ok(key)
  assert.equal((await read('member')).items.some(item => item.url), false)
  await assert.rejects(write({ action: 'reset', rev: 0 }), { status: 409 })
  await write({ ...link, key, parent: '测试验证', label: '测试站点', url: 'https://example.org/tests' })
  assert.deepEqual((await read('member')).items.find(item => item.key === key),
    { key, parent: '测试验证', label: '测试站点', url: 'https://example.org/tests' })
  await write({ action: 'move', key, direction: -1 })
  const siblings = defaultMenus.filter(item => item.parent === '测试验证').map(item => item.key)
  siblings.splice(-1, 0, key)
  assert.deepEqual((await read('member')).items.filter(item => item.parent === '测试验证').map(item => item.key), siblings)
  await write({ action: 'disable', key, disabled: true })
  await write({ action: 'disable', key: '测试验证', disabled: true })
  await write({ action: 'disable', key: '测试验证', disabled: false })
  assert.equal(navigationMenus(await read('member')).get(key).disabled, true)
  await write({ action: 'visibility', key: '测试验证', hidden: true })
  assert.equal((await read('member')).items.some(item => item.url), false)
  if (store.db) {
    const source = directorySources(store.db).find(table => table.name === 'menu_catalog')
    assert.deepEqual(JSON.parse(source.rows()[0].data), await read())
  }
  await write({ action: 'delete', key })
  await write({ action: 'save', key: '项目概览', label: '概览' })
  assert.equal((await read('member')).items.find(item => item.key === '项目概览').label, '概览')
  await write({ action: 'reset' })
  assert.deepEqual(await read(), { rev, items: defaultMenus })
  assert.deepEqual(menuEntries({ rev, items: [] }), defaultMenus)
}

test('SQLite: menu settings, link validation, isolation, conflicts and transfer', async t => {
  const store = openStore(':memory:')
  t.after(() => store.close())
  await contract(store)
})

test('PostgreSQL: menu settings, link validation, isolation and conflicts', isolated, async t => {
  const { url } = await temporaryCluster(t)
  const store = await openTeamPostgres(url)
  try { await contract(store) } finally { await store.close() }
})
