import test from 'node:test'
import assert from 'node:assert/strict'
import { startService } from '../../api/service.mjs'
import { isolated, temporaryCluster } from '../fixtures/postgres-cluster.mjs'

const view = {
  page: '我负责的', filters: { priority: 0 }, q: '失败', mode: '看板',
  sort: 'updated', asc: false, hidden: ['owner'], compact: false, size: 20,
  pinned: ['title'], query: '标题 ~ "异常"',
}
async function exercise(teamPostgresUrl) {
  const app = await startService({ port: 0, filename: ':memory:', teamPostgresUrl })
  const root = app.url + '/team/api/'
  function client() {
    let cookie = ''
    let actor
    async function call(path, data, status = 200, identity = actor) {
      const res = await fetch(root + path, {
        method: data ? 'POST' : 'GET',
        headers: { cookie, 'Content-Type': 'application/json', ...(identity && { 'X-Sib-Actor': String(identity) }) },
        body: data && JSON.stringify(data),
      })
      const body = await res.json()
      assert.ok([status].flat().includes(res.status), path + ': ' + res.status + ' ' + JSON.stringify(body))
      if (path === 'auth/register') {
        cookie = res.headers.get('set-cookie').split(';')[0]
        actor = body.member
      }
      return body
    }
    return {
      register: (name, code) => call('auth/register', { name, code, project: '甲', login: name, password: 'shared-test-12345' }),
      get: (project = 1, status, id) => call('shared-views?project=' + project, null, status, id),
      save: (data, status) => call('shared-views', { actor, project: 1, scope: 'personal', rev: 0, ...data }, status),
      call,
    }
  }
  const admin = client()
  const person = client()
  const create = { action: 'create', name: '首轮', view }
  const home = { project: 0, scope: 'home', action: 'home', home: 'today' }
  try {
    await person.get(1, 401)
    const { member: owner } = await admin.register('admin')
    await admin.call('changes', { kind: 'project', name: '乙' })
    const { code } = await admin.call('admin/invites', { role: '观察员', project: 1 })
    const { member } = await person.register('viewer', code)
    await person.get(1, 409, owner)
    await person.get(2, 403)
    await person.save({ ...create, project: 2 }, 403)
    await person.save({ ...create, scope: 'team' }, 403)
    await person.save({ ...create, actor: owner }, 400)
    await person.save({ ...create, member: owner }, 400)
    await person.save({ ...create, scope: 'home' }, 400)
    await person.save({ ...home, home: 'bad' }, 400)
    await person.save(home)
    assert.deepEqual((await person.get(0)).home, { home: 'today', rev: 1 })
    assert.deepEqual((await admin.get(0)).home, { home: 'issues', rev: 0 })
    await person.save({ ...home, home: 'issues' }, 409)
    await person.save({ ...home, rev: 1, home: 'issues' })
    const star = { project: 0, scope: 'home', action: 'favorite', key: '测试计划', selected: true, rev: 2 }
    await person.save({ ...star, actor: owner }, 400)
    await person.save({ ...star, key: '系统日志' }, 403)
    await person.save({ ...star, key: '项目关系' }, 403)
    await person.save({ ...star, key: '未知菜单' }, 400)
    await person.save({ ...star, selected: 'false' }, 400)
    await person.save({ ...star, home: 'today' }, 400)
    await person.save(star)
    await person.save({ ...star, key: '缺陷管理' }, 409)
    await person.save({ ...star, key: '缺陷管理', rev: 3 })
    await person.save({ ...star, rev: 4 })
    await person.save({ ...home, rev: 5 })
    assert.deepEqual((await person.get(0)).home, { home: 'today', favorites: ['测试计划', '缺陷管理'], rev: 6 })
    assert.deepEqual((await admin.get(0)).home, { home: 'issues', rev: 0 })
    await person.save({ ...star, selected: false, rev: 6 })
    assert.deepEqual((await person.get(0)).home, { home: 'today', favorites: ['缺陷管理'], rev: 7 })
    await person.save({ ...star, key: '缺陷管理', selected: false, rev: 7 })
    assert.deepEqual((await person.get(0)).home, { home: 'today', rev: 8 })
    await admin.save({ ...star, key: '项目关系', rev: 0 })
    assert.deepEqual((await admin.get(0)).home.favorites, ['项目关系'])
    for (const invalid of [
      { results: [{ id: 2 }] }, { filters: { owner: 88 } }, { query: '未知 = 1' },
      { filters: { priority: 99 } }, { filters: { state: 99 } }, { q: 'x'.repeat(513) },
      { sort: 'affiliation' }, { page: '测试计划', planId: 1 }, { hidden: ['title'] },
    ]) await person.save({ ...create, view: { ...view, ...invalid } }, 400)
    const team = { scope: 'team' }
    const published = (await admin.save({ ...create, ...team })).team.views[0]
    await admin.save({ ...team, rev: 1, action: 'default', id: published.id })
    assert.equal((await person.get()).team.defaultId, published.id)
    await person.save({ ...team, rev: 2, action: 'remove', id: published.id }, 403)
    const mine = (await person.save(create)).personal.views[0]
    assert.notEqual(mine.id, published.id)
    assert.deepEqual(mine.view, view)
    assert.deepEqual((await admin.get()).personal.views, [])
    assert.deepEqual((await admin.get(2)).team.views, [])
    await admin.save({ action: 'remove', id: mine.id }, 404)
    await person.save({ ...create, rev: 1 }, 400)
    await person.save({ action: 'default', id: mine.id, rev: 1 })
    await person.save({ action: 'remove', id: mine.id, rev: 1 }, 409)
    assert.equal((await person.get()).personal.defaultId, mine.id)
    await person.save({ action: 'default', id: null, rev: 2 })
    assert.equal((await person.get()).personal.defaultId, null)
    await admin.save({ ...team, rev: 2, action: 'replace', id: published.id, view: { ...view, q: '新版' } })
    const latest = await person.get()
    assert.equal(latest.personal.views[0].view.q, '失败')
    assert.equal(latest.team.views[0].view.q, '新版')
    await admin.save({ ...team, rev: 3, action: 'rename', id: published.id, name: '改名' })
    await admin.save({ ...team, rev: 4, action: 'remove', id: published.id })
    assert.deepEqual((await person.get()).team, { rev: 5, views: [], defaultId: null })
    const race = await Promise.all([admin.save(create, [200, 409]), admin.save(create, [200, 409])])
    assert.equal(race.filter((r) => r.personal?.rev === 1).length, 1)
    assert.equal(race.filter((r) => r.code === 'VIEWS_CHANGED').length, 1)
    const fields = { name: '支付缺陷', department: '研发', recipients: [owner], match: { module: 2 }, enabled: true }
    const transfer = { action: 'transfer', operation: 'save', rev: 1, fields }
    await person.save({ ...transfer, rev: 3 }, 403)
    await admin.save({ ...transfer, scope: 'team', rev: 5 }, 400)
    await admin.save({ ...transfer, fields: { ...fields, recipients: [member] } }, 400)
    await admin.call('admin/departments', { actor: owner, action: 'create', rev: 0, name: '研发', managerId: owner })
    assert.deepEqual((await admin.call('shared-views?project=1&departments=1')).departments,
      [{ name: '研发', managerId: owner }])
    const saved = (await admin.save(transfer)).personal
    assert.deepEqual(saved.transfers, [{ ...fields, id: 2 }])
    assert.equal(saved.views.length, 1)
    assert.deepEqual(await admin.call('shared-views?project=1&transfers=1'),
      { actor: owner, project: 1, personal: { rev: 2, transfers: saved.transfers } })
    await admin.save(transfer, 409)
    assert.equal((await person.get()).personal.transfers, undefined)
    assert.equal((await admin.get(2)).personal.transfers, undefined)
    const changed = await admin.save({ action: 'rename', id: saved.views[0].id, name: '新视图', rev: 2 })
    assert.deepEqual(changed.personal.transfers, saved.transfers)
    await admin.save({ ...transfer, rev: 3, fields: { ...fields, name: '备用', match: {} } })
    const moved = await admin.save({ action: 'transfer', operation: 'move', id: 4, direction: -1, rev: 4 })
    assert.deepEqual(moved.personal.transfers.map(item => item.id), [4, 2])
    await admin.save({ action: 'transfer', operation: 'toggle', id: 2, rev: 5 })
    await admin.save({ action: 'transfer', operation: 'remove', id: 4, rev: 6 })
    assert.deepEqual((await admin.get()).personal.transfers, [{ ...fields, id: 2, enabled: false }])
    await admin.call('admin/member', { id: member, role: '观察员', projects: [2] })
    await person.get(1, 403)
    await person.save({ action: 'remove', id: mine.id, rev: 3 }, 403)
  } finally {
    await app.close()
  }
}

test('shared view contracts and isolation (SQLite)', () => exercise())
test('shared view contracts and isolation (PostgreSQL)', isolated, async (t) =>
  exercise((await temporaryCluster(t)).url))
