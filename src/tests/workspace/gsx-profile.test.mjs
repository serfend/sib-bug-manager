import assert from 'node:assert/strict'
import test from 'node:test'
import { fixtureStore } from '../fixtures/store.mjs'

const fields = {
  title: '连接异常', description: '重连后断开', owner: 2, tester: 3, severity: '建议',
  frequency: '仅出现一次', category: '蓝牙问题', foundVersion: ' V1.0 ',
}

function setup(t) {
  const store = fixtureStore()
  t.after(store.close)
  const project = store.mutate({ kind: 'project', actor: 1, name: 'GSX', defectProfile: 'gsx' })
  const members = store.getMembers()
  for (const index of [1, 2, 3]) members[index].projects = [project]
  members[3].role = '观察员'
  store.set('members', members)
  const create = (data = fields, target = project) =>
    store.mutate({ kind: 'create', actor: 1, project: target, fields: data })
  const edit = (id, patch, actor = 1) => store.mutate({
    kind: 'edit', actor, project: 1, targets: [{ id, rev: store.getIssue(id).rev }], fields: patch,
  })
  return { store, project, create, edit, read: store.getIssue }
}

test('GSX is an immutable, independent project choice; neither clients nor parents can override a defect profile', (t) => {
  const { store, project, create, edit, read } = setup(t)
  const add = { kind: 'project', actor: 1, parentId: project, workflow: 'kanban', name: '子项目' }
  for (const defectProfile of [null, 'legacy', 'GSX', '', 0, true, ['gsx'], {}]) {
    assert.throws(() => store.mutate({ ...add, defectProfile }), { status: 400 })
  }
  const child = store.mutate(add)
  const rename = { kind: 'rename', actor: 1, name: '重命名', project }
  assert.throws(() => store.mutate({ ...rename, defectProfile: null }), { status: 400 })
  assert.throws(() => store.mutate({ ...rename, project: 1, defectProfile: 'gsx' }), { status: 400 })
  store.mutate(rename)
  const id = create()
  const issue = read(id)
  assert.equal(issue.defectProfile, 'gsx')
  assert.ok(!('workflow' in issue))
  assert.equal(issue.environment, 1)
  assert.equal(issue.priority, 2)
  assert.equal(issue.foundVersion, 'V1.0')
  assert.equal(JSON.parse(store.db.prepare('SELECT extra FROM issues WHERE id=?').get(id).extra).tester, 3)
  const old = create({ title: '旧表单' }, child)
  assert.equal(read(old).workflow, 'kanban')
  assert.ok(!('defectProfile' in read(old)))
  for (const bad of [{ tester: 1 }, { department: '' }, { affiliation: 'GSX' }, { priority: 4 },
    { title: '字'.repeat(121) }, { severity: '建议' }, { category: '功能问题' }, { frequency: '大概率复现' }]) {
    assert.throws(() => edit(old, bad), { status: 400 })
    assert.throws(() => create({ title: '旧项目', ...bad }, child), { status: 400 })
  }
  edit(old, { severity: '轻微', category: '功能', frequency: '经常' })
  assert.equal(read(old).severity, '轻微')
  for (const bad of [{ defectProfile: 'gsx' }, { profile: 'gsx' }, { unknown: 0 }, { constructor: 'x' }]) {
    assert.throws(() => edit(id, bad), { status: 400 })
    assert.throws(() => create({ ...fields, ...bad }), { status: 400 })
  }
  assert.throws(() => store.mutate({ kind: 'create', project: 1, actor: 1, defectProfile: 'gsx',
    fields: { title: '伪造' } }), { status: 400 })
  assert.deepEqual(read(id), issue)
})

test('GSX validates required fields after merging and rejects invalid assignments, dictionary values and lengths', (t) => {
  const { create, edit, read } = setup(t)
  const id = create()
  const initial = read(id)
  for (const key of Object.keys(fields)) {
    const omitted = { ...fields }
    delete omitted[key]
    assert.throws(() => create(omitted), { status: 400 }, key)
    assert.throws(() => edit(id, { [key]: typeof fields[key] === 'string' ? '  ' : 0 }), { status: 400 }, key)
  }
  for (const key of ['owner', 'tester']) {
    for (const value of [null, -1, 0, '2', 4, 5, 999]) {
      assert.throws(() => create({ ...fields, [key]: value }), { status: 400 })
      assert.throws(() => edit(id, { [key]: value }), { status: 400 })
    }
  }
  for (const bad of [
    { title: '字'.repeat(256) }, { description: 'x'.repeat(5001) }, { foundVersion: 'v'.repeat(65) },
    { severity: '轻微' }, { category: '功能' }, { frequency: '经常' }, { environment: 4 },
    { priority: 5 }, { priority: -1 }, { priority: '4' }, { priority: 3.5 }, { priority: null },
    { department: 'a\nb' }, { department: null }, { department: 'A'.repeat(65) },
    { affiliation: 'b\rc' }, { affiliation: 'b\u2028c' }, { affiliation: 1 }, { affiliation: 'B'.repeat(65) },
    { startDate: '2026-02-02', dueDate: '2026-02-01' },
  ]) {
    assert.throws(() => create({ ...fields, ...bad }), { status: 400 })
    assert.throws(() => edit(id, { title: '不应保存', ...bad }), { status: 400 })
  }
  assert.throws(() => edit(id, { owner: 0, state: 1 }), { status: 400 })
  assert.throws(() => edit(id, { owners: [] }), { status: 400 })
  assert.deepEqual(read(id), initial)
  edit(id, { owners: [2, 3] })
  assert.deepEqual(read(id).owners, [2, 3])
})

test('GSX supports all observed choices; staff, optional labels and dictionary edits are audited and idempotent', (t) => {
  const { create, edit, read } = setup(t)
  const id = create({ ...fields, title: '字'.repeat(255), affiliation: 'A'.repeat(64), department: 'B'.repeat(64) })
  const patch = { tester: 2, priority: 4, department: ' 质量 ', affiliation: ' A ', environment: 3 }
  edit(id, patch)
  const updated = read(id)
  assert.equal(updated.tester, 2)
  assert.equal(updated.priority, 4)
  assert.equal(updated.department, '质量')
  assert.equal(updated.affiliation, 'A')
  assert.equal(updated.history.at(-1).assignedTo, undefined)
  for (const label of ['测试人员', '成员2', 'P4', '最低', '处理部门', '归属项目', '注册环境']) {
    assert.ok(updated.history.at(-1).action.includes(label), label)
  }
  edit(id, patch)
  assert.deepEqual(read(id), updated)
  edit(id, { department: ' ', affiliation: '', environment: 2 })
  const cleared = read(id)
  assert.ok(!('department' in cleared) && !('affiliation' in cleared))
  assert.match(cleared.history.at(-1).action, /清空了处理部门.*清空了归属项目.*预生产环境/)
  const choices = {
    severity: ['致命', '严重', '一般', '建议'],
    frequency: ['必现', '大概率复现', '小概率复现', '仅出现一次'],
    category: ['功能问题', '接口问题', 'UI问题', '蓝牙问题', '兼容性问题', '易用性问题', '需求问题',
      '需求变更问题', '算法问题', '性能问题', '安全问题', '硬件问题'],
    environment: [0, 1, 2, 3], priority: [0, 1, 2, 3, 4],
  }
  for (const [key, values] of Object.entries(choices)) {
    for (const value of values) {
      edit(id, { [key]: value })
      assert.equal(read(id)[key], value)
    }
  }
})

test('affiliation never grants access; historical staff can stay on unrelated edits but new assignments are checked', (t) => {
  const { store, create, edit, read } = setup(t)
  const id = create({ ...fields, affiliation: 'A' })
  const members = store.getMembers()
  assert.equal(store.snapshot(members[4]).issues.length, 0)
  assert.throws(() => edit(id, { title: '越权' }, 5), { status: 404 })
  assert.throws(() => edit(id, { title: '只读' }, 4), { status: 403 })
  members[1].projects = [1]
  members[2].role = '观察员'
  store.set('members', members)
  edit(id, { description: '补充描述' })
  const before = read(id)
  assert.equal(before.owner, 2)
  assert.equal(before.tester, 3)
  assert.throws(() => edit(id, { tester: 2 }), { status: 400 })
  assert.throws(() => edit(id, { owner: 3 }), { status: 400 })
  const other = create({ title: '旧项目' }, 1)
  assert.throws(() => store.mutate({ kind: 'edit', actor: 1, fields: { tester: 1 },
    targets: [{ id, rev: before.rev }, { id: other, rev: 1 }] }), { status: 400 })
  assert.deepEqual(read(id), before)
  edit(id, { owner: 1, tester: 1 })
  assert.equal(read(id).history.at(-1).assignedTo, 1)
})
