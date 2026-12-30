import assert from 'node:assert/strict'
import test from 'node:test'
import {
  assignmentFields, matchTransfer, transferContacts, transferError,
} from '../../shared/transfer-presets.mjs'
import { transferDepartments } from '../../api/workspace/shared-views.mjs'
import { defaultMenus, menuEntries } from '../../shared/menu-catalog.mjs'
import { isMenuKey } from '../../shared/menu-favorites.mjs'
import { fixtureStore } from '../fixtures/store.mjs'

const project = { id: 1 }
const standard = { id: 1, name: '默认', enabled: true, recipients: [1], match: {} }
const team = { id: 2, name: '支付', enabled: true, department: '结算组', recipients: [2, 3],
  match: { module: 0, priority: 0, category: '性能', keyword: 'API' } }
const person = { id: 3, name: '接口', enabled: true, recipients: [2], match: { keyword: 'Api' } }
const draft = { module: 0, priority: 0, category: '性能', title: '退款 api 超时' }

test('existing project menus acquire one favoritable transfer page under defect tracking', () => {
  const items = defaultMenus.filter(item => item.key !== '转接预设')
  const merged = menuEntries({ rev: 1, items })
  assert.deepEqual(merged.filter(row => row.key === '转接预设'), [{ key: '转接预设', parent: '缺陷跟踪' }])
  assert.equal(isMenuKey('转接预设'), true)
  assert.deepEqual(menuEntries({ rev: 2, items: merged }), merged)
})

test('transfer conditions use AND, ordered winners, literal keywords and a last-resort default', t => {
  const store = fixtureStore()
  t.after(store.close)
  const contacts = transferContacts(store.getMembers(), 1)
  const items = [standard, team, person]
  assert.equal(transferError(items, project), '')
  assert.equal(matchTransfer(items, contacts, draft), team)
  assert.equal(matchTransfer([person, team], contacts, draft), person)
  for (const change of [{ priority: 1 }, { module: 1 }, { category: undefined }])
    assert.equal(matchTransfer(items, contacts, { ...draft, ...change }), person)
  assert.equal(matchTransfer(items, contacts, { ...draft, title: '' }), standard)
  assert.equal(matchTransfer([{ ...team, match: { keyword: '.*' } }], contacts, draft), undefined)
  assert.equal(matchTransfer([{ ...team, enabled: false }, { ...person, match: undefined }], contacts, draft), undefined)
  contacts.delete(3)
  assert.equal(matchTransfer(items, contacts, draft), person)
  assert.equal(matchTransfer([team], contacts, draft), undefined)
})

test('preset validation rejects duplicate active rules, invalid choices and unsupported targets', () => {
  for (const patch of [{ name: '' }, { recipients: [] }, { recipients: [1, 1] }, { department: 'A\nB' },
    { match: null }, { match: { module: -1 } }, { match: { category: '算法问题' } }, { match: { priority: 4 } },
    { match: { keyword: ' ' } }, { match: { state: 3 } }, { enabled: 1 }, { project: 1 }])
    assert.ok(transferError([{ ...team, ...patch }], project))
  assert.equal(transferError([{ ...team, match: { priority: 4, category: '算法问题' } }],
    { ...project, defectProfile: 'gsx' }), '')
  assert.ok(transferError([standard, { ...team, match: {} }], project))
  assert.ok(transferError([person, { ...team, match: { keyword: 'api' } }], project))
  assert.equal(transferError([person, { ...team, match: { keyword: 'api' }, enabled: false }], project), '')
})

test('project department candidates never expose unauthorized managers or private details', t => {
  const store = fixtureStore()
  t.after(store.close)
  const members = store.getMembers()
  const catalog = JSON.stringify({ items: [{ name: '支付', managerId: 2, description: '内部' },
    { name: '支持', managerId: 90 }] })
  assert.deepEqual(transferDepartments(members[1], project, members, catalog), [{ name: '支付', managerId: 2 }])
  assert.deepEqual(transferDepartments(members[0], project, members, catalog),
    [{ name: '支付', managerId: 2 }, { name: '支持' }])
})

test('department follows a standard assignment, survives unrelated edits, and clears on reassignment', t => {
  const store = fixtureStore()
  t.after(store.close)
  const create = fields => store.mutate({ actor: 1, project: 1, kind: 'create', fields: { title: '退款', ...fields } })
  const id = create(assignmentFields([2, 3], project, '结算组'))
  const read = () => store.getIssue(id)
  const edit = (fields, actor = 1) => store.mutate({ actor, project: 1, kind: 'edit', fields, targets: [{ id, rev: read().rev }] })
  assert.deepEqual(read().owners, [2, 3])
  assert.deepEqual(read().history[0].assignedIds, [2, 3])
  assert.equal(read().transferDepartment, '结算组')
  assert.throws(() => create({ transferDepartment: '无接收人' }), { status: 400 })
  assert.throws(() => edit({ transferDepartment: '非法\n名称' }), { status: 400 })
  assert.throws(() => edit({ transferDepartment: '越权' }, 2), { status: 403 })
  edit({ title: '退款失败' })
  assert.equal(read().transferDepartment, '结算组')
  edit(assignmentFields([2, 3], project, '运营'))
  assert.equal(read().transferDepartment, '运营')
  assert.equal(read().history.at(-1).assignedTo, undefined)
  edit({ owner: 3 })
  assert.equal(read().transferDepartment, undefined)
  assert.match(read().history.at(-1).action, /清空了转接部门/)
  const gsx = { ...project, defectProfile: 'gsx' }
  assert.deepEqual(assignmentFields([2], gsx, '运营'), { owner: 2, owners: undefined, department: '运营' })
  assert.equal(Object.hasOwn(assignmentFields([2], gsx, ''), 'department'), false)
})
