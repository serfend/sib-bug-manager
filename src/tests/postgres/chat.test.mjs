import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { startService } from '../../api/service.mjs'
import { migrateTeam } from '../../api/postgres/import.mjs'
import { prepareForward } from '../../api/workspace/chat-forward.mjs'
import { png } from '../fixtures/attachment-png.mjs'
import { isolated, temporaryCluster } from '../fixtures/postgres-cluster.mjs'

const root = 'chat/1'
const project = root + '/project'
const password = 'chat-test-Password-42'
const delivery = { mode: 'silent', folded: true }
const notifications = { atMe: true, atAll: false, announcement: false, todo: true }
const contactProfile = {
  rev: 0, remark: '设备联调', phone: '+86 010-55550101', muted: true, blocked: true,
  hideMine: true, hideTheirs: false, chatOnly: false,
}

function client(app, headers = {}) {
  async function call(path, body, status = 200) {
    const file = body instanceof FormData
    const res = await fetch(app.url + '/team/api/' + path, {
      headers: { ...headers, ...(body && !file && { 'content-type': 'application/json' }) },
      method: body ? 'POST' : 'GET', body: file ? body : JSON.stringify(body),
    })
    if (res.status !== status) assert.fail(path + ' expected ' + status + ', got ' + res.status + ': ' + await res.text())
    if (res.headers.get('set-cookie')) headers.cookie = res.headers.get('set-cookie').split(';')[0]
    if (!res.headers.get('content-type')?.includes('application/json')) return res
    const value = await res.json()
    if (path === 'auth/register') headers['X-Sib-Actor'] = String(value.member)
    return value
  }
  async function register(login, admin, role = '开发工程师') {
    const invite = admin && await admin.call('admin/invites', { role, project: 1 })
    return (await call('auth/register', { login, name: login, project: '聊天项目', password, code: invite?.code })).member
  }
  return { call, register, headers }
}

function form(clientId, fields) {
  const data = new FormData()
  data.set('clientId', clientId)
  for (const [key, value] of Object.entries(fields)) data.set(key, value)
  return data
}

async function exercise(t, teamPostgresUrl) {
  const app = await startService({ port: 0, filename: ':memory:', teamPostgresUrl })
  try {
    await checkAccess(t, app)
  } finally {
    await app.close()
  }
}

async function checkPresence(t, viewer, admin, id) {
  const path = root + '/presence'
  const tab = { client: 'a'.repeat(32) }
  const other = { client: 'b'.repeat(32) }
  const read = async () => (await admin.call(root)).presence
  await viewer.call(path, { ...tab, idle: -1 }, 400)
  await viewer.call(path, { ...tab, mode: 'offline' }, 400)
  await viewer.call(path, { ...tab, leave: true, mode: 'busy' }, 400)
  let now = Date.now()
  const clock = t.mock.method(Date, 'now', () => now)
  try {
    assert.deepEqual((await read()).members, {})
    assert.equal((await viewer.call(path, { ...tab, idle: 299999 })).changed, true)
    assert.deepEqual((await read()).members, { [id]: 'online' })
    now++
    assert.equal((await read()).members[id], 'away')
    await viewer.call(path, { ...other, mode: 'busy' })
    await viewer.call(path, { ...tab, idle: 300000 })
    assert.equal((await read()).members[id], 'busy')
    assert.equal((await viewer.call(path, other)).changed, false)
    await viewer.call(path, { ...other, leave: true })
    assert.equal((await read()).members[id], 'away')
    await viewer.call(path, tab)
    assert.equal((await read()).members[id], 'busy')
    await viewer.call(path, { ...tab, mode: 'invisible' })
    assert.deepEqual(await read(), { members: {}, mode: 'online' })
    assert.equal((await viewer.call(root)).presence.mode, 'invisible')
    await viewer.call(path, { ...tab, mode: 'away' })
    await viewer.call(path, tab)
    assert.equal((await read()).members[id], 'away')
    await viewer.call(path, { ...tab, mode: 'online' })
    now += 96000
    assert.deepEqual((await read()).members, {})
  } finally {
    clock.mock.restore()
    await viewer.call(path, { ...tab, leave: true })
  }
}

async function checkAccess(t, app) {
  const admin = client(app), developer = client(app), tester = client(app), viewer = client(app)
  await admin.call(root, undefined, 401)
  const owner = await admin.register('owner')
  const dev = await developer.register('developer', admin)
  const qa = await tester.register('tester', admin, '测试工程师')
  const observer = await viewer.register('viewer', admin, '观察员')
  await checkPresence(t, viewer, admin, observer)
  const contacts = root + '/contacts'
  const catalog = 'admin/departments'
  await admin.call(catalog, { actor: owner, action: 'create', name: '研发', rev: 0, description: '内部说明' })
  await admin.call(catalog, { actor: owner, action: 'create', name: '质量', parentId: 1, managerId: owner, rev: 1 })
  await admin.call(catalog, { actor: owner, action: 'create', name: '其他', rev: 2 })
  await admin.call(catalog, { actor: owner, action: 'assign', id: 2, rev: 3, members: [{ id: qa, rev: 0 }] })
  const directory = await developer.call(contacts)
  assert.deepEqual(directory, {
    rev: 0, groups: [], assignments: { [qa]: 2 },
    departments: [{ id: 1, name: '研发' }, { id: 2, name: '质量', parentId: 1 }],
  })
  const save = { kind: 'save', rev: 0, name: '  QA  ', members: [owner, qa] }
  await viewer.call(contacts, save, 403)
  for (const members of [[dev], [qa, qa], [999999]]) await developer.call(contacts, { ...save, members }, 400)
  const book = await developer.call(contacts, save)
  const id = book.groups[0].id
  assert.deepEqual(book, { rev: 1, groups: [{ id, name: 'QA', members: [owner, qa] }] })
  assert.deepEqual((await admin.call(contacts)).groups, [])
  await admin.call(contacts, { rev: 0, kind: 'delete', id }, 404)
  await developer.call(contacts, save, 409)
  await developer.call(contacts, { ...save, rev: 1, name: 'qa' }, 400)
  const changed = await developer.call(contacts, { ...save, rev: 1, id, name: '验证', members: [] })
  assert.deepEqual(changed.groups, [{ id, name: '验证', members: [] }])
  assert.deepEqual(await developer.call(contacts, { kind: 'delete', id, rev: 2 }), { rev: 3, groups: [] })
  await admin.call(contacts, { ...save, members: [dev, qa] })
  await client(app, { cookie: admin.headers.cookie }).call(root, undefined, 409)
  await client(app, { ...admin.headers, 'X-Sib-Actor': String(dev) }).call(root, undefined, 409)
  const { rooms } = await admin.call(root)
  assert.deepEqual(rooms.map(r => r.id), ['project'])
  assert.equal(rooms[0].owner, owner)
  assert.deepEqual(rooms[0].members, [owner, dev, qa, observer])
  const publish = { kind: 'publish', id: null, title: '  联调安排 ', text: ' 今天\r\n请确认。 ', author: dev }
  const announcements = project + '/announcement'
  for (const text of [null, ' \n ', '\u200b', 'a\0b', 'a'.repeat(2001)]) {
    await admin.call(announcements, { ...publish, text }, 400)
  }
  await admin.call(announcements, { ...publish, title: 'a'.repeat(61) }, 400)
  await developer.call(announcements, publish, 403)
  await viewer.call(announcements, publish, 403)
  const notice = (await admin.call(announcements, publish)).announcement
  assert.equal(notice.author, owner)
  assert.equal(notice.title, '联调安排')
  assert.equal(notice.text, '今天\n请确认。')
  assert.deepEqual(notice.confirmed, [owner])
  assert.deepEqual((await viewer.call(root)).rooms[0].announcement, { ...notice, confirmed: [] })
  const confirm = { kind: 'confirm', id: notice.id, member: dev }
  const confirmed = await viewer.call(announcements, confirm)
  assert.deepEqual(confirmed.announcement.confirmed, [observer])
  assert.deepEqual((await admin.call(root)).rooms[0].announcement.confirmed, [owner, observer])
  assert.deepEqual((await developer.call(root)).rooms[0].announcement.confirmed, [])
  assert.deepEqual(confirmed.read, {})
  assert.equal(confirmed.unread, 0)
  assert.deepEqual(await viewer.call(announcements, confirm), confirmed)
  await admin.call(announcements, publish, 409)
  const update = { ...publish, id: notice.id, text: '明天' }
  const updated = (await admin.call(announcements, update)).announcement
  assert.notEqual(updated.id, notice.id)
  assert.deepEqual(updated.confirmed, [owner])
  await viewer.call(announcements, confirm, 409)
  await admin.call(announcements, { kind: 'withdraw', id: notice.id }, 409)
  await admin.call(announcements, update, 409)
  await developer.call(announcements, { kind: 'withdraw', id: updated.id }, 403)
  await admin.call(announcements, { kind: 'withdraw', id: updated.id })
  assert.equal((await developer.call(root)).rooms[0].announcement, undefined)
  assert.equal((await viewer.call(project + '/inbox', { kind: 'hide', through: 0 })).dismissed, 'hide')
  assert.equal((await viewer.call(project + '/inbox', { kind: 'restore' })).dismissed, undefined)
  const mine = await developer.call(project + '/profile', { remark: ' 我的项目 ', nickname: ' 前端小组 ', member: qa })
  assert.equal(mine.owner, owner)
  assert.equal(mine.name, '项目群')
  assert.equal(mine.remark, '我的项目')
  assert.deepEqual(mine.cards, { [dev]: '前端小组' })
  const peerRoom = (await tester.call(root)).rooms[0]
  assert.equal(peerRoom.remark, undefined)
  assert.deepEqual(peerRoom.cards, mine.cards)
  await developer.call(project + '/profile', { remark: '不会保存', nickname: '@假名' }, 400)
  await developer.call(project + '/profile', { remark: 'x'.repeat(41) }, 400)
  await developer.call(project + '/profile', { nickname: 'x'.repeat(25) }, 400)
  await developer.call(project + '/profile', { nickname: null }, 400)
  await developer.call(project + '/profile', { remark: '跨\n行' }, 400)
  await developer.call(project + '/profile', {}, 400)
  const restored = await developer.call(project + '/profile', { nickname: '' })
  assert.equal(restored.cards, undefined)
  assert.equal(restored.remark, '我的项目')
  await viewer.call(root, { members: [dev] }, 403)
  await viewer.call(project + '/messages', form('bad', { text: 'blocked' }), 403)
  await viewer.call(project + '/messages', form('bad', { file: new File(['x'], 'demo.png') }), 403)
  await admin.call(root, { members: [owner] }, 400)
  await admin.call(root, { members: [dev, qa] }, 400)
  await admin.call(root, { members: [999999] }, 400)
  await admin.call(root, { members: [dev], name: 'x'.repeat(41) }, 400)
  await admin.call(project + '/messages', form('bad', { text: ' ' }), 400)
  await admin.call(project + '/messages', form('bad', { text: 'x'.repeat(4001) }), 400)
  await admin.call(project + '/messages', form('bad', { file: new File(['x'], 'demo.html') }), 415)
  await admin.call(project + '/messages', form('bad', { file: new File(['x'], 'demo.png') }), 400)
  const [a, b] = await Promise.all([developer.call(root, { members: [qa] }), tester.call(root, { members: [dev] })])
  assert.equal(a.kind, 'direct')
  assert.equal(a.owner, undefined)
  assert.equal(a.id, b.id)
  const privateRoom = root + '/' + a.id
  await developer.call(privateRoom + '/announcement', publish, 400)
  await developer.call(privateRoom + '/profile', { remark: '私聊' }, 400)
  const messages = privateRoom + '/messages'
  const text = 'private-测试 100%_DONE'
  const send = () => developer.call(messages, form('retry', { text, file: new File([png], '截屏.png') }))
  const [first, same] = await Promise.all([send(), send()])
  assert.deepEqual(first, same)
  assert.equal(first.sender, dev)
  assert.equal(first.file.type, 'image/png')
  const file = privateRoom + '/files/' + first.id
  const download = await tester.call(file)
  assert.equal(download.headers.get('x-content-type-options'), 'nosniff')
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), png)
  assert.deepEqual((await tester.call(messages + '?q=%25_done')).messages, [first])
  assert.deepEqual((await tester.call(messages + '?q=%25xx')).messages, [])
  const listed = async () => (await tester.call(root)).rooms.find(r => r.id === a.id)
  const endpoint = contacts + '/' + dev + '/profile'
  await developer.call(endpoint, contactProfile, 400)
  await tester.call(contacts + '/999999/profile', contactProfile, 400)
  for (const fields of [{ phone: '1a2b' }, { muted: 1 }, { remark: 'x\ny' }, { remark: 'x'.repeat(41) }])
    await tester.call(endpoint, { ...contactProfile, ...fields }, 400)
  const saved = await tester.call(endpoint, { ...contactProfile, remark: '  设备联调 ', owner })
  assert.deepEqual(saved, { ...contactProfile, rev: 1 })
  assert.deepEqual((await tester.call(root)).profiles, { [dev]: saved })
  assert.deepEqual((await developer.call(root)).profiles, {})
  assert.deepEqual((await admin.call(root)).profiles, {})
  await viewer.call(endpoint, contactProfile)
  await developer.call(root, { members: [observer] }, 403)
  assert.ok(!(await viewer.call(root)).rooms.some(room => room.kind === 'direct'))
  await tester.call(endpoint, contactProfile, 409)
  assert.deepEqual(await send(), first)
  await developer.call(messages, form('blocked', { text: '未送达' }), 403)
  await developer.call(messages, form('blocked-file', { file: new File(['test'], 'demo.txt') }), 403)
  assert.deepEqual((await tester.call(messages)).messages, [first])
  await tester.call(endpoint, { ...saved, blocked: false })
  assert.equal((await listed()).unread, 1)
  assert.deepEqual((await listed()).last, first)
  assert.equal((await admin.call(root)).rooms.length, 1)
  await admin.call(messages, undefined, 404)
  await admin.call(file, undefined, 404)
  await admin.call(privateRoom + '/members', { members: [observer] }, 404)
  await admin.call(privateRoom + '/read', { id: first.id }, 404)
  await tester.call(privateRoom + '/recall', { id: first.id }, 403)
  await tester.call(project + '/messages', form('quote', { text, replyTo: first.id }), 404)
  await tester.call(project + '/files/' + first.id, undefined, 404)
  await tester.call(project + '/read', { id: first.id }, 404)
  const reply = await tester.call(messages, form('reply', { text: '已确认', replyTo: first.id }))
  assert.deepEqual(reply.reply, { id: first.id, sender: dev, text })
  await tester.call(privateRoom + '/read', { id: reply.id })
  await tester.call(privateRoom + '/read', { id: first.id })
  assert.equal((await listed()).read[qa], reply.id)
  assert.equal((await listed()).unread, 0)
  await developer.call(privateRoom + '/recall', { id: first.id })
  const history = await tester.call(messages)
  assert.ok(history.messages[0].recalled && history.messages[1].reply.recalled)
  assert.equal(JSON.stringify(history).includes('private-'), false)
  assert.equal((await listed()).last.reply.recalled, true)
  assert.equal((await send()).recalled, true)
  assert.equal((await tester.call(messages + '?q=private')).messages.length, 0)
  assert.deepEqual((await tester.call(messages + '?sender=' + dev)).messages, [])
  await tester.call(file, undefined, 404)
  await tester.call(messages, form('quote', { text, replyTo: first.id }), 404)
  const layout = '  开始\n\n\u{1f44d}完成\t  \n'
  const inline = (offsets) => {
    const body = form('inline', { text: layout, file: new File(['log'], '排查.log') })
    offsets.forEach((offset, i) => {
      body.append('image', new File([png], '截图-' + i + '.png'))
      body.append('offset', offset)
    })
    return body
  }
  for (const invalid of [[-1], [layout.length + 1], [7], [4, 1], Array(10).fill(0)]) {
    await developer.call(messages, inline(invalid), 400)
  }
  await developer.call(messages, form('bad', { image: new File([png], 'x.png') }), 400)
  await developer.call(messages, form('bad', { image: new File([png], 'x.log'), offset: 0 }), 415)
  const offsets = [0, 6, 6, 8, layout.length]
  const mixed = await developer.call(messages, inline(offsets))
  assert.equal(mixed.text, layout)
  assert.deepEqual(mixed.images, offsets.map((offset, i) => ({
    offset, name: '截图-' + i + '.png', type: 'image/png', size: png.length, width: 3, height: 2, position: i + 1,
  })))
  assert.deepEqual(await developer.call(messages, inline(offsets)), mixed)
  assert.deepEqual((await listed()).last, mixed)
  assert.deepEqual((await tester.call(messages + '?q=-2.png')).messages, [mixed])
  const pathToFile = privateRoom + '/files/' + mixed.id
  assert.equal(await (await tester.call(pathToFile)).text(), 'log')
  assert.deepEqual(Buffer.from(await (await tester.call(pathToFile + '/2')).arrayBuffer()), png)
  await tester.call(pathToFile + '/6', undefined, 404)
  await tester.call(project + '/files/' + mixed.id + '/1', undefined, 404)
  await admin.call(pathToFile + '/1', undefined, 404)
  const quoted = await tester.call(messages, form('mixed-reply', { text: '收到', replyTo: mixed.id }))
  assert.equal(quoted.reply.text, '[图片]  开始\n\n[图片][图片]\u{1f44d}[图片]完成\t  \n[图片]')
  await developer.call(privateRoom + '/recall', { id: mixed.id })
  await tester.call(pathToFile + '/2', undefined, 404)
  assert.ok(!(await developer.call(messages, inline(offsets))).images)
  assert.ok((await listed()).last.reply.recalled)
  for (const page of ['https://example.com', '系统管理', '不存在']) {
    await developer.call(messages, form('invalid-share', { page }), 400)
  }
  const card = await tester.call(messages, form('page', { page: '测试计划' }))
  assert.equal(card.page, '测试计划')
  const report = form('report', { text: '**日志**：见图', markdown: true, page: '项目概览', replyTo: card.id })
  for (const [offset, item] of [[7, new File(['trace'], 'trace.log')], [7, new File([png], 'issue.png')],
    [9, new File(['report'], 'report.md')]]) {
    report.append('attachment', item)
    report.append('offset', offset)
  }
  const rich = await developer.call(messages, report)
  assert.equal(rich.markdown, true)
  assert.equal(rich.page, '项目概览')
  assert.equal(rich.reply.text, '[界面] 测试计划')
  assert.deepEqual(rich.files.map(({ position, offset }) => [position, offset]), [[1, 7], [3, 9]])
  assert.equal(rich.images[0].position, 2)
  assert.deepEqual((await tester.call(messages + '?q=report.md')).messages, [rich])
  assert.deepEqual((await tester.call(messages + '?q=' + encodeURIComponent('项目概览'))).messages, [rich])
  const url = privateRoom + '/files/' + rich.id + '/3'
  assert.equal(await (await tester.call(url)).text(), 'report')
  await admin.call(url, undefined, 404)
  const summary = await tester.call(messages, form('summary', { text: '确认', replyTo: rich.id }))
  assert.equal(summary.reply.text, '[界面] 项目概览 **日志**：[文件] trace.log[图片]见图[文件] report.md')
  await developer.call(privateRoom + '/recall', { id: rich.id })
  await tester.call(url, undefined, 404)
  assert.ok((await listed()).last.reply.recalled)
  const group = await developer.call(root, { members: [owner, qa], name: '  验证群  ', owner })
  assert.equal(group.name, '验证群')
  assert.equal(group.owner, dev)
  const path = root + '/' + group.id
  await viewer.call(path + '/announcement', publish, 404)
  const bulletin = (await developer.call(path + '/announcement', publish)).announcement
  assert.equal(bulletin.author, dev)
  await tester.call(path + '/announcement', { ...publish, id: bulletin.id }, 403)
  await viewer.call(path + '/profile', { remark: '不在群里' }, 404)
  const profile = await developer.call(path + '/profile', { remark: 'private-group', nickname: '开发组' })
  assert.equal(profile.cards[dev], '开发组')
  assert.equal(profile.remark, 'private-group')
  assert.equal((await developer.call(root)).rooms.find(r => r.kind === 'project').remark, '我的项目')
  await viewer.call(path + '/messages', undefined, 404)
  await viewer.call(path + '/messages?sender=' + dev, undefined, 404)
  const { result: issue } = await admin.call('changes', { kind: 'create', project: 1, fields: { title: '登录异常' } })
  const linked = await developer.call(path + '/messages', form('defect', { issue }))
  assert.equal(linked.issue, issue)
  assert.deepEqual((await tester.call(path + '/messages?q=sib-' + issue)).messages, [linked])
  const clock = t.mock.method(Date, 'now', () => linked.created + 120001)
  try {
    await developer.call(path + '/recall', { id: linked.id }, 403)
  } finally {
    clock.mock.restore()
  }
  const added = await admin.call(path + '/members', { members: [observer] })
  assert.equal(added.owner, dev)
  assert.equal(added.remark, undefined)
  assert.equal(added.cards[dev], '开发组')
  assert.deepEqual(added.members, [owner, dev, qa, observer])
  assert.deepEqual((await viewer.call(path + '/messages')).messages, [linked])
  const filter = path + '/messages?sender=' + dev
  const note = await tester.call(path + '/messages', form('note', { text: 'SIB-' + issue }))
  const next = await developer.call(path + '/messages', form('update', { text: '已修复' }))
  assert.deepEqual((await viewer.call(filter)).messages, [linked, next])
  assert.deepEqual((await viewer.call(filter + '&before=' + note.id)).messages, [linked])
  assert.deepEqual((await viewer.call(filter + '&q=sib-' + issue)).messages, [linked])
  await viewer.call(filter + '&around=' + linked.id, undefined, 400)
  await viewer.call(path + '/messages?sender=0', undefined, 400)
  await viewer.call(path + '/messages?sender=2147483648', undefined, 400)
  await viewer.call(path + '/read', { id: linked.id })
  const target = path + '/members/' + qa
  const promote = { kind: 'admin', enabled: true }
  const silence = { kind: 'silence', enabled: true }
  const remove = { kind: 'remove' }
  const setCard = { kind: 'card', name: '  测试负责人 ' }
  await viewer.call(target, setCard, 403)
  await tester.call(target, promote, 403)
  await admin.call(target, promote, 403)
  await developer.call(path + '/members/' + observer, promote, 400)
  await developer.call(path + '/members/' + dev, remove, 403)
  await developer.call(privateRoom + '/members/' + qa, silence, 400)
  await developer.call(target, { kind: 'admin', enabled: 'true' }, 400)
  await developer.call(target, { kind: 'card', name: '@test' }, 400)
  assert.equal((await tester.call(target, setCard)).cards[qa], '测试负责人')
  assert.deepEqual((await developer.call(target, promote)).admins, [qa])
  await tester.call(path + '/members/' + dev, silence, 403)
  const changedNotice = await tester.call(path + '/announcement', { ...publish, id: bulletin.id, text: '排期已更新' })
  assert.equal(changedNotice.announcement.author, qa)
  await tester.call(path + '/members/' + owner, remove, 403)
  assert.equal((await tester.call(path + '/members/' + observer, setCard)).cards[observer], '测试负责人')
  await tester.call(path + '/members/' + observer, { kind: 'card', name: '' })
  assert.equal((await developer.call(target, { kind: 'admin', enabled: false })).admins, undefined)
  await tester.call(path + '/members/' + observer, remove, 403)
  assert.deepEqual((await admin.call(target, silence)).silenced, [qa])
  const latest = await admin.call(path + '/announcement', { ...publish, id: changedNotice.announcement.id })
  await tester.call(path + '/announcement', { ...confirm, id: latest.announcement.id })
  await tester.call(path + '/announcement', { ...publish, id: latest.announcement.id }, 403)
  await tester.call(path + '/profile', { nickname: '不可修改' }, 403)
  assert.equal((await tester.call(path + '/profile', { remark: '个人备注' })).remark, '个人备注')
  await tester.call(path + '/messages', form('muted', { text: 'blocked' }), 403)
  await tester.call(path + '/mark', { id: linked.id, featured: true }, 403)
  await tester.call(path + '/members', { members: [owner] }, 403)
  await tester.call(target, { kind: 'silence', enabled: false }, 403)
  await tester.call(path + '/messages')
  await tester.call(messages, form('can-still-dm', { text: '私聊' }))
  await developer.call(target, { kind: 'silence', enabled: false })
  const sent = await tester.call(path + '/messages', form('unmuted', { file: new File(['x'], 'log.txt') }))
  const after = await developer.call(target, remove)
  await tester.call(path + '/profile', { remark: '已移出' }, 404)
  assert.ok(!after.members.includes(qa) && !after.cards?.[qa])
  assert.ok(!(await tester.call(root)).rooms.some(r => r.id === group.id))
  await tester.call(path + '/announcement', { ...confirm, id: latest.announcement.id }, 404)
  await tester.call(path + '/messages', undefined, 404)
  await tester.call(path + '/inbox', { kind: 'restore' }, 404)
  await tester.call(path + '/files/' + sent.id, undefined, 404)
  await tester.call(path + '/changes?since=0', undefined, 404)
  await tester.call(path + '/delete', { id: sent.id }, 404)
  await tester.call(path + '/read', { id: sent.id }, 404)
  await tester.call(path + '/messages', form('removed', { text: 'blocked' }), 404)
  assert.ok((await developer.call(path + '/members', { members: [qa] })).members.includes(qa))
  const batch = project + '/members/manage'
  const pair = [dev, qa]
  for (const members of [[], [qa, qa], [owner, qa], [qa, '1']]) {
    await admin.call(batch, { ...remove, members }, 400)
  }
  await admin.call(batch, { ...setCard, members: pair }, 400)
  const cards = { [dev]: '开发联调', [qa]: '测试验收' }
  await admin.call(batch, { kind: 'card', members: pair, names: { ...cards, [qa]: '@无效' } }, 400)
  assert.equal((await admin.call(root)).rooms.find(r => r.kind === 'project').cards, undefined)
  assert.deepEqual((await admin.call(batch, { kind: 'card', members: pair, names: cards })).cards, cards)
  await admin.call(batch, { ...promote, members: [dev, observer] }, 400)
  assert.equal((await admin.call(root)).rooms.find(r => r.kind === 'project').admins, undefined)
  assert.deepEqual(new Set((await admin.call(batch, { ...promote, members: pair })).admins), new Set(pair))
  await tester.call(batch, { ...remove, members: [observer, dev] }, 403)
  assert.ok((await viewer.call(root)).rooms.some(r => r.kind === 'project'))
  assert.equal((await admin.call(batch, { ...promote, enabled: false, members: pair })).admins, undefined)
  assert.deepEqual(new Set((await admin.call(batch, { ...silence, members: pair })).silenced), new Set(pair))
  assert.equal((await admin.call(batch, { ...silence, enabled: false, members: pair })).silenced, undefined)
  assert.deepEqual((await admin.call(batch, { ...remove, members: pair })).members, [owner, observer])
  await admin.call(batch, { ...silence, members: [observer, qa] }, 404)
  assert.equal((await admin.call(project + '/members', { members: pair })).silenced, undefined)
  const projectTarget = project + '/members/' + qa
  await admin.call(projectTarget, silence)
  await tester.call(project + '/messages', form('blocked', { text: 'blocked' }), 403)
  await admin.call(projectTarget, remove)
  await tester.call(project + '/profile', { nickname: '已移出' }, 404)
  await tester.call(project + '/messages', undefined, 404)
  await tester.call(project + '/messages', form('again', { text: 'blocked' }), 404)
  assert.ok(!(await tester.call(root)).rooms.some(r => r.kind === 'project'))
  await developer.call(project + '/members', { members: [qa] }, 403)
  await admin.call(project + '/members', { members: [qa] })
  await tester.call(project + '/messages', form('back', { text: '已恢复' }))
  await viewer.call(path + '/profile', { remark: '个人关注' })
  await viewer.call(path + '/profile', { remark: '修改', nickname: '公开' }, 403)
  const observed = (await viewer.call(root)).rooms.find(r => r.id === group.id)
  assert.equal(observed.remark, '个人关注')
  assert.equal(observed.read[observer], linked.id)
  const reset = await developer.call(path + '/profile', { remark: ' ', nickname: '' })
  assert.equal(reset.remark, undefined)
  assert.equal(reset.cards, undefined)
  await checkInbox(admin, developer, tester, dev)
  await checkMessageActions(developer, tester, viewer, path, privateRoom, dev)
  await checkBatchMessages(developer, tester, viewer, admin, path, privateRoom)
  await checkSharedCards(admin, developer, tester, owner, dev, observer)
  await checkGroupNotifications(admin, developer, viewer, dev, observer, privateRoom)
  await checkAssist(t, developer, tester, admin, viewer, privateRoom, dev, qa)
  const { result: other } = await admin.call('changes', { kind: 'project', name: '另一个项目' })
  await admin.call('chat/' + other + '/project/messages', form('wrong', { issue }), 404)
  await developer.call('chat/' + other, undefined, 404)
  await developer.call('chat/' + other + '/contacts', undefined, 404)
  assert.deepEqual((await admin.call('chat/' + other + '/contacts')).groups, [])
  await admin.call('admin/member', { id: qa, role: '测试工程师', projects: [other] })
  assert.deepEqual((await admin.call(contacts)).groups[0].members, [dev])
  assert.deepEqual((await admin.call(contacts)).departments, [])
  await tester.call(path + '/messages', undefined, 404)
  await tester.call(messages, undefined, 404)
  await developer.call(messages, undefined, 404)
  await admin.call('admin/user-status', { actor: owner, id: dev, disabled: true })
  await admin.call(project + '/messages', form('disabled-card', { card: JSON.stringify({ kind: 'contact', id: dev }) }), 404)
  assert.equal((await viewer.call(root)).rooms.find(r => r.id === group.id).owner, undefined)
  await developer.call(root, undefined, 401)
  await admin.call(root, { members: [dev] }, 400)
  for (const stream of ['business', 'operations']) {
    const logs = await admin.call('admin/logs?stream=' + stream)
    assert.equal(JSON.stringify(logs).includes('private-'), false)
  }
}

async function checkGroupNotifications(admin, developer, viewer, dev, observer, direct) {
  const group = await admin.call(root, { name: '群消息验证', members: [dev, observer] })
  const path = root + '/' + group.id
  const profile = path + '/profile'
  const get = async client => (await client.call(root)).rooms.find(r => r.id === group.id)
  const send = (clientId, text, fields) => admin.call(path + '/messages', form(clientId, { text, ...fields }))
  await developer.call(direct + '/profile', { delivery }, 400)
  await viewer.call(profile, { delivery: { mode: 'blocked', folded: true } }, 400)
  await viewer.call(profile, { delivery: { mode: 'other', folded: false } }, 400)
  await viewer.call(profile, { notifications: { ...notifications, atMe: 1 } }, 400)
  await viewer.call(profile, { notifications: null }, 400)
  await viewer.call(profile, { delivery, notifications, member: dev })
  await viewer.call(profile, { remark: 'private-alerts' })
  assert.deepEqual((await get(viewer)).delivery, delivery)
  assert.deepEqual((await get(viewer)).notifications, notifications)
  assert.equal((await get(developer)).delivery, undefined)
  assert.equal((await get(admin)).notifications, undefined)
  await developer.call(profile, { nickname: '设计师', notifications })
  const first = await send('first', '@viewer @全体成员 @设计师 参加验收')
  await send('everyone', '@全体 开始')
  const last = await send('last', 'test@viewer.org @viewer2')
  for (const reader of [viewer, developer]) {
    const room = await get(reader)
    assert.equal(room.unread, 3)
    assert.equal(room.alerts.categorized, 2)
    assert.equal(room.alerts.enabled, 1)
    assert.ok(room.alerts.atMe && !room.alerts.atAll)
  }
  const mark = todo => admin.call(path + '/mark', { id: first.id, todo })
  await mark('todo')
  assert.equal((await get(viewer)).alerts.enabled, 1)
  await viewer.call(path + '/read', { id: last.id })
  const { alerts } = await get(viewer)
  assert.ok(alerts.todo && alerts.extra === 1 && alerts.todoVersion > 0)
  await viewer.call(path + '/read', { id: last.id, todoVersion: alerts.todoVersion })
  await admin.call(path + '/mark', { id: first.id, featured: true })
  assert.equal((await get(viewer)).alerts, undefined)
  await mark('done')
  await mark('todo')
  assert.ok((await get(viewer)).alerts.todoVersion > alerts.todoVersion)
  await mark(null)
  assert.equal((await get(viewer)).alerts, undefined)

  const blocked = { mode: 'blocked', folded: false }
  for (const reader of [viewer, developer]) await reader.call(profile, { delivery: blocked })
  const hidden = await send('hidden', '@viewer secret', { attachment: new File(['abc'], 'private.log'), offset: 0 })
  const resume = { mode: 'notify', folded: false }
  await viewer.call(profile, { delivery: resume })
  assert.equal((await get(viewer)).last.id, last.id)
  assert.equal((await get(viewer)).unread, 0)
  assert.deepEqual((await viewer.call(path + '/messages?q=secret')).messages, [])
  await viewer.call(path + '/files/' + hidden.id + '/1', undefined, 404)
  await viewer.call(path + '/messages?around=' + hidden.id, undefined, 404)
  const reply = await send('reply', 'visible', { replyTo: hidden.id })
  assert.equal((await get(viewer)).last.reply, undefined)
  assert.equal((await get(viewer)).last.id, reply.id)
  assert.equal((await get(developer)).last.id, last.id)
  assert.equal((await get(admin)).last.reply.id, hidden.id)

  const batch = root + '/group-policies'
  const change = { id: group.id, notifications: { atAll: true } }
  for (const changes of [[], [null], [change, change], [{ id: group.id }], [{ id: group.id, notifications: {} }],
    [{ ...change, notifications: { unknown: false } }], [{ ...change, delivery: { mode: 'invalid', folded: false } }]]) {
    await viewer.call(batch, { changes }, 400)
  }
  await developer.call(batch, { changes: [{ id: group.id, delivery }, { id: direct.split('/').at(-1), delivery }] }, 409)
  assert.deepEqual((await get(developer)).delivery, blocked)
  await viewer.call(batch, { changes: [change, { id: 'forbidden', delivery }] }, 409)
  assert.deepEqual((await get(viewer)).notifications, notifications)
  await viewer.call(path + '/inbox', { kind: 'hide', through: reply.id })
  const result = await viewer.call(batch, { changes: [change, { id: 'project', delivery }] })
  const updated = result.find(room => room.id === group.id)
  assert.deepEqual(result.find(room => room.id === 'project').delivery, delivery)
  assert.deepEqual(updated.notifications, { ...notifications, atAll: true })
  assert.deepEqual(updated.delivery, resume)
  assert.equal(updated.remark, 'private-alerts')
  assert.equal(updated.dismissed, 'hide')
  assert.equal(updated.read[observer], last.id)
  assert.deepEqual((await get(developer)).notifications, notifications)
  assert.deepEqual((await get(developer)).delivery, blocked)
}

async function checkSharedCards(admin, developer, outsider, owner, dev, observer) {
  const path = project + '/messages'
  const friend = { kind: 'friend', id: dev }
  const share = (id, ref) => form(id, { card: JSON.stringify(ref) })
  for (const value of ['invalid', 'null', '{"kind":"contact","id":"1"}', JSON.stringify({ ...friend, name: '伪造' })]) {
    await admin.call(path, form('invalid-card', { card: value }), 400)
  }
  await admin.call(path, share('not-friend', friend), 409)
  const friends = root + '/friends'
  const [{ token }] = await admin.call(friends, { member: dev, kind: 'request' })
  await admin.call(path, share('pending-friend', friend), 409)
  await developer.call(friends, { member: owner, kind: 'accept', token })
  const sent = await admin.call(path, share('friend-card', friend))
  assert.deepEqual(sent.card, { ...friend, name: 'developer' })
  await admin.call(friends, { member: dev, kind: 'remove', token })
  assert.deepEqual(await admin.call(path, share('friend-card', friend)), sent)
  await admin.call(path, share('former-friend', friend), 409)
  const group = await admin.call(root, { members: [dev, observer], name: '安装包复核' })
  await admin.call(root + '/' + group.id + '/profile', { remark: '我的群备注' })
  const ref = { kind: 'group', id: group.id }
  await outsider.call(path, share('forbidden-group', ref), 404)
  const shared = await admin.call(path, share('group-card', ref))
  assert.deepEqual(shared.card, { ...ref, name: group.name })
  const inbox = (await outsider.call(root)).rooms
  assert.equal(inbox.some(r => r.id === group.id), false)
  assert.deepEqual(inbox.find(r => r.id === 'project').last.card, shared.card)
  assert.deepEqual((await developer.call(path + '?q=' + encodeURIComponent(group.name))).messages, [shared])
  const reply = await developer.call(path, form('quote-card', { text: '收到', replyTo: shared.id }))
  assert.equal(reply.reply.text, '[群聊名片] ' + group.name)
  await admin.call(project + '/recall', { id: shared.id })
  const items = (await developer.call(path)).messages
  assert.equal(items.find(m => m.id === shared.id).card, undefined)
  assert.equal(items.find(m => m.id === reply.id).reply.text, '')
  assert.deepEqual((await developer.call(path + '?q=' + encodeURIComponent(group.name))).messages, [])
}

async function checkAssist(t, author, peer, outsider, viewer, path, sender, recipient) {
  const create = path + '/assist'
  const request = { clientId: 'a'.repeat(32), share: true }
  await author.call(project + '/assist', request, 400)
  await author.call(create, { ...request, share: '1' }, 400)
  await viewer.call(create, request, 403)
  const message = await author.call(create, request)
  assert.equal(message.assist.sharer, sender)
  assert.deepEqual(await author.call(create, request), message)
  await peer.call(create, request, 409)
  const call = create + '/' + message.id
  const sdp = 'v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\n'
  const mapping = { candidate: 'candidate:1 1 udp 1677734911 192.0.2.5 45678 typ srflx raddr 0.0.0.0 rport 0', sdpMLineIndex: 0 }
  const ice = { command: 'ice', candidates: [mapping] }
  assert.equal((await author.call(call)).iceServers, undefined)
  await author.call(call, ice, 409)
  await outsider.call(call, ice, 404)
  await outsider.call(call, undefined, 404)
  await outsider.call(call, { command: 'accept' }, 404)
  await peer.call(call, { command: 'cancel' }, 403)
  await author.call(call, { command: 'accept' }, 403)
  await author.call(call, { command: 'offer', sdp }, 409)
  await peer.call(call, { command: 'accept' })
  const config = await author.call(call)
  assert.equal(config.trickle, true)
  if (process.env.SIB_CHAT_ICE_SERVERS === undefined) {
    assert.deepEqual(config.iceServers[0], { urls: 'stun:stun.cloudflare.com:3478' })
  }
  await author.call(call, ice, 409)
  await author.call(call, { ...ice, candidates: Array(33).fill(mapping) }, 400)
  await author.call(call, { ...ice, candidates: [{ ...mapping, candidate: mapping.candidate + '\r\na=bad' }] }, 400)
  await peer.call(call, { command: 'decline' }, 409)
  await peer.call(call, { command: 'offer', sdp }, 409)
  await author.call(call, { command: 'offer', sdp: sdp + 'm=audio 10' }, 400)
  await author.call(call, { command: 'offer', sdp })
  await author.call(call, { command: 'offer', sdp }, 409)
  await peer.call(call, ice, 409)
  await author.call(call, ice)
  await author.call(call, ice)
  assert.deepEqual((await peer.call(call)).candidates, [mapping])
  assert.equal((await author.call(call)).candidates, undefined)
  assert.ok(!JSON.stringify(await peer.call(path + '/messages')).includes('192.0.2.5'))
  assert.equal((await peer.call(call)).sdp, sdp)
  assert.equal((await author.call(call)).sdp, undefined)
  assert.equal((await peer.call(path + '/messages')).messages.at(-1).assist.state, 'accepted')
  assert.ok(!JSON.stringify(await peer.call(path + '/messages')).includes('UDP/TLS'))
  await peer.call(call, { command: 'answer', sdp })
  await peer.call(call, ice)
  const late = { ...mapping, sdpMLineIndex: 1 }
  await author.call(call, { ...ice, candidates: [late] })
  assert.deepEqual((await peer.call(call)).candidates, [mapping, late])
  assert.equal((await peer.call(call)).sdp, undefined)
  assert.deepEqual((await author.call(call)).candidates, [mapping])
  assert.equal((await author.call(call)).sdp, sdp)
  await author.call(call, { command: 'connected' })
  assert.equal((await author.call(call)).sdp, undefined)
  assert.equal((await author.call(call)).candidates, undefined)
  assert.equal((await peer.call(call)).candidates, undefined)
  await peer.call(call, ice, 409)
  await peer.call(call, { command: 'end' })
  assert.equal((await author.call(call)).state, 'ended')
  assert.equal((await author.call(call, { command: 'end' })).assist.state, 'ended')
  const second = await author.call(create, { clientId: 'b'.repeat(32), share: false })
  assert.equal(second.assist.sharer, recipient)
  const expiry = t.mock.method(Date, 'now', () => second.assist.expires + 1)
  try {
    assert.equal((await peer.call(create + '/' + second.id)).state, 'expired')
    await peer.call(create + '/' + second.id, { command: 'accept' }, 409)
  } finally {
    expiry.mock.restore()
  }
  await author.call(path + '/recall', { id: second.id })
  await peer.call(create + '/' + second.id, undefined, 404)
  const third = await author.call(create, { clientId: 'c'.repeat(32), share: true })
  await peer.call(path + '/delete', { id: third.id })
  assert.equal((await author.call(create + '/' + third.id)).state, 'ended')
  const fourth = await author.call(create, { clientId: 'd'.repeat(32), share: false })
  await peer.call(path + '/inbox', { kind: 'delete', clearHistory: true, through: fourth.id })
  assert.equal((await author.call(create + '/' + fourth.id)).state, 'ended')
}

async function checkMessageActions(author, peer, viewer, path, direct, dev) {
  const messages = path + '/messages', mark = path + '/mark'
  const listed = async user => (await user.call(root)).rooms.find(room => path === root + '/' + room.id)
  const { id } = await author.call(messages, form('marked', {
    text: '记录排查步骤', attachment: new File(['test'], 'test.log'), offset: 6,
  }))
  await viewer.call(mark, { id, featured: true }, 403)
  await peer.call(direct + '/mark', { id, todo: 'todo' }, 400)
  await peer.call(direct + '/messages?filter=featured', undefined, 400)
  await peer.call(project + '/mark', { id, featured: true }, 404)
  await peer.call(project + '/delete', { id }, 404)
  await peer.call(mark, { id, featured: true, todo: 'todo' }, 400)
  await peer.call(mark, { id, todo: 'done' }, 409)
  await peer.call(mark, { id, featured: true })
  await author.call(mark, { id, todo: 'todo' })
  const room = await listed(peer)
  assert.ok(room.last.featured && room.last.todo === 'todo')
  const query = messages + '?filter=featured&sender=' + dev + '&q=test.log'
  assert.deepEqual((await viewer.call(query)).messages, [room.last])
  await peer.call(mark, { id, todo: 'done' })
  assert.deepEqual((await viewer.call(messages + '?filter=todo')).messages, [])
  assert.equal((await viewer.call(messages + '?filter=done')).messages[0].id, id)
  assert.deepEqual(await author.call(path + '/changes?since=' + room.messageVersion), [{ id, featured: true, todo: 'done' }])
  await peer.call(mark, { id, todo: 'todo' })
  const version = (await listed(author)).messageVersion
  await peer.call(path + '/delete', { id })
  assert.equal((await listed(peer)).unread, room.unread - 1)
  assert.notEqual((await listed(peer)).last.id, id)
  assert.deepEqual(await peer.call(path + '/changes?since=' + version), [{ id, deleted: true }])
  assert.deepEqual(await author.call(path + '/changes?since=' + version), [])
  assert.deepEqual((await peer.call(query)).messages, [])
  await peer.call(messages + '?around=' + id, undefined, 404)
  await peer.call(path + '/files/' + id + '/1', undefined, 404)
  await peer.call(messages, form('blocked-quote', { text: '引用', replyTo: id }), 404)
  await peer.call(mark, { id, todo: null }, 404)
  const reply = await author.call(messages, form('marked-quote', { text: '已更新', replyTo: id }))
  assert.equal(reply.reply.id, id)
  assert.equal((await listed(peer)).last.reply, undefined)
  assert.equal((await peer.call(messages)).messages.at(-1).reply, undefined)
  assert.equal((await viewer.call(query)).messages[0].id, id)
  await author.call(path + '/recall', { id })
  assert.deepEqual((await viewer.call(query)).messages, [])
  assert.deepEqual(await viewer.call(path + '/changes?since=' + version), [{ id, recalled: true }])
  await author.call(mark, { id, featured: true }, 404)
  const own = await author.call(direct + '/messages', form('own', { text: '仅本人删除' }))
  await author.call(direct + '/delete', { id: own.id })
  await author.call(direct + '/messages', form('own', { text: '重发' }), 409)
  assert.deepEqual((await peer.call(direct + '/messages')).messages.at(-1), own)
}

async function checkBatchMessages(author, peer, viewer, outsider, path, direct) {
  const first = await author.call(direct + '/messages', form('batch-first', {
    text: '数据核对', attachment: new File(['before'], 'sample.log'), offset: 2,
  }))
  const second = await peer.call(direct + '/messages', form('batch-peer', { text: '收到', replyTo: first.id }))
  const third = await author.call(direct + '/messages', form('batch-last', { file: new File(['after'], 'end.txt') }))
  const batch = direct + '/batch', url = path + '/forward'
  const ids = [third.id, second.id, first.id]
  const send = { source: direct.slice(root.length + 1), clientId: 'merged', text: '汇总', ids }
  for (const invalid of [[], [first.id, first.id], [0], ['1'], Array.from({ length: 101 }, (_, i) => i + 1)]) {
    await author.call(batch, { operation: 'delete', ids: invalid }, 400)
    await author.call(url, { ...send, ids: invalid }, 400)
  }
  await outsider.call(url, send, 404)
  await viewer.call(url, send, 403)
  await author.call(batch, { operation: 'recall', ids }, 403)
  await author.call(batch, { operation: 'delete', ids: [first.id, 999999] }, 404)
  const extra = await peer.call(path + '/messages', form('outer-file', {
    text: '补充', attachment: new File(['outside'], 'sample.log'), offset: 2,
  }))
  const merged = await author.call(url, send)
  assert.equal(merged.forward.count, 3)
  assert.equal(merged.text, '汇总')
  assert.deepEqual(await author.call(url, send), merged)
  assert.deepEqual((await viewer.call(path + '/messages')).messages.at(-1), merged)
  const content = url + '/' + merged.id, file = path + '/files/' + merged.id + '/'
  const record = await viewer.call(content)
  assert.deepEqual(record.map(r => r.text), ['数据核对', '收到', ''])
  assert.equal(record[0].attachments[0].offset, 2)
  assert.equal(record[2].attachments[0].position, 2)
  assert.ok(record.every(r => !r.clientId && !r.reply && !r.id))
  await author.call(direct + '/forward/' + merged.id, undefined, 404)
  const outer = await peer.call(project + '/forward', {
    source: path.slice(root.length + 1), ids: [merged.id, extra.id], clientId: 'nested', text: '复核',
  })
  assert.equal(outer.forward.count, 2)
  assert.deepEqual(outer.forward.lines[1], { sender: merged.sender, text: '[聊天记录] 汇总' })
  const nested = await outsider.call(project + '/forward/' + outer.id)
  assert.equal(nested[0].attachments[0].position, 1)
  const remapped = structuredClone(record)
  remapped[0].attachments[0].position = 2
  remapped[2].attachments[0].position = 3
  assert.deepEqual(nested[1], {
    sender: merged.sender, created: merged.created, text: '汇总', forward: { ...merged.forward, items: remapped },
  })
  await peer.call(batch, { operation: 'delete', ids })
  await peer.call(url, { ...send, clientId: 'hidden' }, 404)
  assert.deepEqual((await peer.call(direct + '/messages')).messages.filter(m => ids.includes(m.id)), [])
  assert.deepEqual((await author.call(direct + '/messages')).messages.slice(-3), [first, second, third])
  const mine = [first.id, third.id]
  await author.call(batch, { operation: 'recall', ids: mine })
  await author.call(url, { ...send, clientId: 'recalled' }, 404)
  const recent = (await author.call(direct + '/messages')).messages.slice(-3)
  assert.ok(recent[0].recalled && recent[2].recalled && recent[1].reply.recalled)
  assert.deepEqual(await viewer.call(content), record)
  assert.equal(await (await viewer.call(file + '1')).text(), 'before')
  assert.equal(await (await viewer.call(file + '2')).text(), 'after')
  await viewer.call(path + '/batch', { operation: 'delete', ids: [merged.id] })
  await viewer.call(content, undefined, 404)
  await viewer.call(file + '1', undefined, 404)
  await author.call(path + '/batch', { operation: 'recall', ids: [merged.id] })
  await author.call(content, undefined, 404)
  await author.call(file + '2', undefined, 404)
  const again = await outsider.call(project + '/forward', {
    source: 'project', ids: [outer.id], clientId: 'nested-again',
  })
  assert.equal(again.forward.count, 1)
  const [entry] = await viewer.call(project + '/forward/' + again.id)
  assert.equal(entry.text, '复核')
  assert.deepEqual(entry.forward, { ...outer.forward, items: nested })
  const files = project + '/files/' + again.id + '/'
  assert.equal(await (await viewer.call(files + '1')).text(), 'outside')
  assert.equal(await (await viewer.call(files + '2')).text(), 'before')
  assert.equal(await (await viewer.call(files + '3')).text(), 'after')
}

async function checkInbox(admin, developer, outsider, dev) {
  const { id } = await admin.call(root, { members: [dev] })
  const path = root + '/' + id
  const inbox = path + '/inbox', messages = path + '/messages'
  const listed = async user => (await user.call(root)).rooms.find(room => room.id === id)
  const send = () => admin.call(messages, form('original', {
    text: '旧记录', attachment: new File(['old'], 'old.log'), offset: 1,
  }))
  const first = await send()
  const hide = { kind: 'hide', through: first.id }
  const remove = { kind: 'delete', through: first.id, clearHistory: true }
  await outsider.call(inbox, remove, 404)
  await admin.call(inbox, { ...remove, clearHistory: 'false' }, 400)
  await admin.call(inbox, { ...remove, through: 0 }, 409)
  await admin.call(inbox, hide)
  assert.equal((await listed(admin)).dismissed, 'hide')
  assert.equal((await listed(developer)).dismissed, undefined)
  assert.equal((await admin.call(root, { members: [dev] })).dismissed, undefined)
  await admin.call(inbox, { ...remove, clearHistory: false })
  assert.equal((await listed(admin)).dismissed, 'delete')
  assert.deepEqual((await admin.call(inbox, { kind: 'restore' })).last, first)
  const deleted = await admin.call(inbox, remove)
  assert.equal(deleted.last, undefined)
  assert.equal(deleted.clearedThrough, first.id)
  assert.deepEqual((await admin.call(messages)).messages, [])
  assert.deepEqual((await admin.call(messages + '?q=old.log')).messages, [])
  await admin.call(messages + '?around=' + first.id, undefined, 404)
  await admin.call(messages, form('original', { text: 'retry' }), 409)
  await admin.call(messages, form('bad-quote', { text: '引用', replyTo: first.id }), 404)
  const file = path + '/files/' + first.id + '/1'
  await admin.call(file, undefined, 404)
  assert.equal(await (await developer.call(file)).text(), 'old')
  const reply = await developer.call(messages, form('reply', { text: '新消息', replyTo: first.id }))
  assert.ok(reply.reply.text.includes('旧'))
  const current = await listed(admin)
  assert.equal(current.dismissed, undefined)
  assert.equal(current.unread, 1)
  assert.equal(current.last.reply, undefined)
  assert.deepEqual((await admin.call(messages)).messages, [current.last])
  assert.deepEqual((await admin.call(messages + '?before=' + reply.id)).messages, [])
  assert.deepEqual((await developer.call(messages)).messages, [first, reply])
  await admin.call(inbox, { ...hide, through: reply.id })
  assert.equal((await listed(admin)).unread, 0)
  assert.equal((await listed(developer)).read[first.sender], undefined)
  await developer.call(messages, form('wake', { text: '重新出现' }))
  assert.equal((await listed(admin)).dismissed, undefined)
  assert.equal((await listed(admin)).unread, 1)
  assert.equal((await admin.call(messages)).messages.length, 2)
}

test('chat: nested forwards enforce depth and combined original message limits', () => {
  const source = id => ({ message: { id, sender: 1, created: id, text: '消息' + id } })
  const wrap = (id, sources) => {
    const { preview, items } = prepareForward(sources)
    return { message: { ...source(id).message, forward: preview }, content: JSON.stringify(items) }
  }
  const originals = Array.from({ length: 100 }, (_, index) => source(index + 1))
  const a = wrap(101, originals.slice(0, 50))
  const b = wrap(102, originals.slice(50))
  assert.throws(() => prepareForward([a, b, source(103)]), /100 条原始消息/)
  let record = wrap(104, [a, b])
  assert.equal(record.message.forward.count, 2)
  for (let depth = 3; depth <= 10; depth++) record = wrap(104 + depth, [record])
  assert.equal(record.message.forward.count, 1)
  assert.throws(() => prepareForward([record]), /10 层聊天记录/)
})

test('SQLite chat: membership, direct privacy, retry, read, recall, files and role changes', (t) => exercise(t))
test('PostgreSQL chat: same HTTP and access contract', isolated, async (t) => {
  const { url } = await temporaryCluster(t)
  await exercise(t, url)
})

async function stream(app, { headers }) {
  const response = await fetch(app.url + '/team/api/events', { headers, signal: AbortSignal.timeout(30000) })
  assert.equal(response.status, 200)
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let pending = ''
  async function expect(frame) {
    while (!pending.includes('\n\n')) {
      const { value, done } = await reader.read()
      assert.equal(done, false)
      pending += value
    }
    const end = pending.indexOf('\n\n')
    assert.equal(pending.slice(0, end), frame)
    pending = pending.slice(end + 2)
  }
  await expect('data: sync')
  return { expect, close: () => reader.cancel() }
}

test('SQLite chat SSE: direct updates and recalls only reach participants and never carry message text', async () => {
  const app = await startService({ port: 0, filename: ':memory:' })
  try {
    const admin = client(app), developer = client(app), tester = client(app)
    await admin.register('owner')
    await developer.register('developer', admin)
    const qa = await tester.register('tester', admin)
    const room = await developer.call(root, { members: [qa] })
    const path = root + '/' + room.id
    const outsider = await stream(app, admin)
    const recipient = await stream(app, tester)
    const sender = await stream(app, developer)
    const send = () => developer.call(path + '/messages', form('private', { text: 'private text' }))
    const item = await send()
    await send()
    await developer.call(path + '/recall', { id: item.id })
    // A workspace update after the chat writes gives every stream a deterministic boundary.
    await admin.call('changes', { kind: 'seen' })
    await outsider.expect('data: sync')
    for (const participant of [sender, recipient]) {
      await participant.expect('event: chat\ndata: {"project":1}')
      await participant.expect('event: chat\ndata: {"project":1,"recalled":' + item.id + '}')
      await participant.expect('data: sync')
    }
    await Promise.all([sender.close(), recipient.close(), outsider.close()])
  } finally {
    await app.close()
  }
})

test('PostgreSQL chat SSE: peer instance gets only an opaque refresh and rechecks membership', isolated, async (t) => {
  const { url } = await temporaryCluster(t)
  const config = { port: 0, filename: ':memory:', teamPostgresUrl: url }
  const local = await startService(config)
  let remote
  try {
    const admin = client(local), developer = client(local), tester = client(local)
    await admin.register('owner')
    await developer.register('developer', admin)
    const qa = await tester.register('tester', admin)
    const room = await developer.call(root, { members: [qa] })
    const path = root + '/' + room.id
    remote = await startService(config)
    const recipient = await stream(remote, tester)
    // The first chat write after HTTP startup must reach an already-open SSE client.
    const privateCall = client(remote, tester.headers).call
    const item = await developer.call(path + '/messages', form('across', { text: 'private cross-server test' }))
    await recipient.expect('event: chat\ndata: {}')
    assert.deepEqual((await privateCall(path + '/messages')).messages, [item])
    await client(remote, admin.headers).call(path + '/messages', undefined, 404)
    await developer.call(path + '/recall', { id: item.id })
    await recipient.expect('event: chat\ndata: {}')
    assert.equal((await privateCall(path + '/messages')).messages[0].recalled, true)
    await recipient.close()
  } finally {
    await remote?.close()
    await local.close()
  }
})

async function saved(t) {
  const temp = await mkdtemp(join(tmpdir(), 'sib-chat-'))
  t.after(() => rm(temp, { recursive: true, force: true, maxRetries: 3 }))
  const filename = join(temp, 'test.sqlite')
  const app = await startService({ filename, port: 0 })
  try {
    const admin = client(app), creator = client(app)
    const owner = await admin.register('admin')
    const dev = await creator.register('developer', admin)
    const qa = await client(app).register('tester', admin)
    const group = await creator.call(root, { members: [owner, qa], name: '验证群' })
    await admin.call(root + '/contacts', { kind: 'save', name: '开发同事', members: [dev], rev: 0 })
    await admin.call(root + '/contacts/' + dev + '/profile', contactProfile)
    await creator.call(root + '/' + group.id + '/members/' + qa, { kind: 'admin', enabled: true })
    await admin.call(root + '/' + group.id + '/profile', { remark: '个人备注', nickname: '验收人', delivery, notifications })
    const path = root + '/' + group.id + '/announcement'
    const { announcement } = await creator.call(path, { kind: 'publish', id: null, text: '升级安排' })
    await admin.call(path, { kind: 'confirm', id: announcement.id })
    const messages = project + '/messages'
    const items = []
    for (let i = 0; i < 56; i++) {
      const body = i ? { text: '列表 ' + i } : { file: new File(['记录'], '调试.log') }
      if (i === 27) Object.assign(body, { image: new File([png], '位置.png'), offset: 2 })
      if (i === 29) Object.assign(body, { card: JSON.stringify({ kind: 'contact', id: dev }) })
      if (i === 28) Object.assign(body, { page: '统计分析', markdown: true, attachment: new File(['abc'], 'abc.log'), offset: 3 })
      items.push(await admin.call(messages, form('msg-' + i, body)))
    }
    const page = await admin.call(messages)
    assert.equal(page.more, true)
    assert.deepEqual(page.messages, items.slice(-50))
    const earlier = await admin.call(messages + '?before=' + page.messages[0].id)
    assert.equal(earlier.more, false)
    assert.deepEqual(earlier.messages, items.slice(0, 6))
    const middle = await admin.call(messages + '?around=' + items[27].id)
    assert.ok(middle.more && middle.newer)
    assert.deepEqual(middle.messages, items.slice(2, 53))
    const later = await admin.call(messages + '?after=' + middle.messages.at(-1).id)
    assert.equal(later.newer, false)
    assert.deepEqual(later.messages, items.slice(53))
    await creator.call(project + '/mark', { id: items[0].id, featured: true })
    await admin.call(project + '/mark', { id: items[0].id, todo: 'todo' })
    await admin.call(project + '/delete', { id: items[54].id })
    await admin.call(project + '/read', { id: items.at(-1).id })
    await creator.call(project + '/inbox', { kind: 'delete', through: items.at(-1).id, clearHistory: true })
    const forward = { source: 'project', ids: items.slice(27, 30).map(item => item.id), clientId: 'saved-merge' }
    await creator.call(root + '/' + group.id + '/forward', forward, 404)
    await admin.call(root + '/' + group.id + '/forward', forward)
    return { filename, headers: admin.headers, items, group, dev }
  } finally {
    await app.close()
  }
}

test('SQLite chat: stable history pages, jump to context and restart with attachment', async (t) => {
  const { filename, headers, items, group, dev } = await saved(t)
  const app = await startService({ filename, port: 0 })
  try {
    const admin = client(app, headers)
    const { rooms } = await admin.call(root)
    const projectRoom = rooms.find(r => r.id === 'project')
    assert.deepEqual(projectRoom.last, items.at(-1))
    assert.equal(rooms.find(r => r.id === group.id).last.forward.count, 3)
    assert.deepEqual((await admin.call(project + '/messages?filter=featured')).messages,
      [{ ...items[0], featured: true, todo: 'todo' }])
    await admin.call(project + '/messages?around=' + items[54].id, undefined, 404)
    assert.equal(projectRoom.owner, items[0].sender)
    assert.equal(rooms.find(r => r.id === group.id).owner, dev)
    assert.equal(rooms.find(r => r.id === group.id).remark, '个人备注')
    assert.deepEqual(rooms.find(r => r.id === group.id).notifications, notifications)
    assert.deepEqual(rooms.find(r => r.id === group.id).delivery, delivery)
    assert.deepEqual(rooms.find(r => r.id === group.id).announcement.confirmed, [items[0].sender, dev])
    assert.deepEqual((await admin.call(root + '/contacts')).groups[0].members, [dev])
    const file = await admin.call(project + '/files/' + items[0].id)
    assert.equal(await file.text(), '记录')
  } finally {
    await app.close()
  }
})

test('SQLite chat: upgrading legacy groups does not invent an owner', async (t) => {
  const { filename, headers, group } = await saved(t)
  const db = new DatabaseSync(filename + '.team')
  try {
    db.exec('ALTER TABLE chat_rooms DROP COLUMN owner')
    db.exec('ALTER TABLE chat_members DROP COLUMN remark')
    db.exec('ALTER TABLE chat_members DROP COLUMN confirmed_announcement')
    for (const col of ['delivery', 'folded', 'notifications', 'seen_todo']) db.exec('ALTER TABLE chat_members DROP COLUMN ' + col)
    for (const column of ['card_kind', 'card_id', 'card_name']) db.exec('ALTER TABLE chat_messages DROP COLUMN ' + column)
    db.exec('DROP TABLE chat_announcements')
    db.exec('DROP TABLE chat_message_state')
    db.exec('DROP TABLE chat_forwards')
  } finally {
    db.close()
  }
  const app = await startService({ filename, port: 0 })
  try {
    const admin = client(app, headers)
    await admin.call(root + '/' + group.id + '/messages', form('first', { text: '旧群消息' }))
    const { rooms } = await admin.call(root)
    assert.equal(rooms.find(r => r.id === group.id).owner, undefined)
    assert.equal(rooms.find(r => r.id === group.id).remark, undefined)
    assert.equal((await admin.call(root + '/' + group.id + '/profile', { remark: '升级后' })).remark, '升级后')
    assert.equal(rooms.find(r => r.kind === 'project').owner, Number(headers['X-Sib-Actor']))
  } finally {
    await app.close()
  }
})

test('SQLite chat migration verifies the full PostgreSQL history and receipts', isolated, async (t) => {
  const { filename, items, group, dev } = await saved(t)
  const { url } = await temporaryCluster(t)
  const source = { filename: filename + '.team', url }
  const counts = await migrateTeam({ ...source, importing: true })
  assert.equal(counts.chat_rooms, 2)
  assert.equal(counts.chat_announcements, 1)
  assert.equal(counts.chat_contacts, 1)
  assert.equal(counts.chat_contact_profiles, 1)
  assert.equal(counts.chat_members, 4)
  assert.equal(counts.chat_member_settings, 2)
  assert.equal(counts.chat_inbox, 1)
  assert.equal(counts.chat_messages, 57)
  assert.equal(counts.chat_attachments, 4)
  assert.equal(counts.chat_forwards, 1)
  assert.equal(counts.chat_message_state, 2)
  assert.deepEqual(await migrateTeam(source), counts)
  const app = await startService({ port: 0, filename: ':memory:', teamPostgresUrl: url })
  try {
    const admin = client(app)
    const { member } = await admin.call('auth/login', { login: 'admin', password })
    admin.headers['X-Sib-Actor'] = String(member)
    const migrated = (await admin.call(root)).rooms.find(r => r.id === group.id)
    assert.deepEqual((await admin.call(root)).profiles[dev], { ...contactProfile, rev: 1 })
    assert.equal(migrated.owner, dev)
    const detail = await admin.call(root + '/' + group.id + '/forward/' + migrated.last.id)
    assert.deepEqual(detail.map(item => item.text), ['列表 27', '列表 28', '列表 29'])
    assert.equal(detail[1].page, '统计分析')
    assert.deepEqual(detail[2].card, items[29].card)
    const copied = await admin.call(root + '/' + group.id + '/files/' + migrated.last.id + '/1')
    assert.deepEqual(Buffer.from(await copied.arrayBuffer()), png)
    assert.equal(migrated.remark, '个人备注')
    assert.deepEqual(migrated.delivery, delivery)
    assert.deepEqual(migrated.notifications, notifications)
    assert.equal(migrated.announcement.text, '升级安排')
    assert.deepEqual(migrated.announcement.confirmed, [member, dev])
    assert.deepEqual((await admin.call(root + '/contacts')).groups[0].members, [dev])
    assert.equal(migrated.cards[member], '验收人')
    assert.deepEqual(migrated.admins, group.members.filter((id) => id !== dev && id !== member))
    const messages = project + '/messages'
    const around = await admin.call(messages + '?around=' + items[27].id)
    assert.deepEqual(around.messages, items.slice(2, 53))
    assert.deepEqual((await admin.call(messages + '?filter=todo')).messages, [{ ...items[0], featured: true, todo: 'todo' }])
    await admin.call(messages + '?around=' + items[54].id, undefined, 404)
    assert.equal(await (await admin.call(project + '/files/' + items[0].id)).text(), '记录')
    const sent = await admin.call(messages, form('migrated', { text: '迁移后' }))
    assert.equal(sent.id, migrated.last.id + 1)
  } finally {
    await app.close()
  }
})
