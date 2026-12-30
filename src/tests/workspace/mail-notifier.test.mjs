import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate as tick } from 'node:timers/promises'
import { createFeishuNotifier } from '../../api/notifications/feishu.mjs'
import { createMailNotifier } from '../../api/notifications/mail-notifier.mjs'
import { defaultPolicies } from '../../shared/mail-policies.mjs'
import { fixtureStore } from '../fixtures/store.mjs'

const settings = { enabled: true, keyReady: true, hasPassword: true, origin: 'https://tracker.test', revision: 8 }
const recipient = (id) => ({ email: id + '@example.org', assigned: true, mentioned: true, status: true })

function setup(t) {
  const store = fixtureStore()
  const staged = [], sent = [], warnings = []
  const storage = { recipient: async (id) => recipient(id) }
  const mail = {
    settings: async () => settings,
    send: async ({ to, render }, revision) => sent.push({ to, ...render(await mail.settings()), revision }),
  }
  const notifier = createMailNotifier({ storage, mail, warn: (...args) => warnings.push(args) })
  t.after(() => { notifier.close(); store.close() })
  const change = (input) => store.mutate({ actor: 1, project: 1, ...input }, undefined, staged)
  const create = (owner, project = 1) => change({
    kind: 'create', project, fields: { title: '私密标题', description: '私密描述', owner },
  })
  return { store, mail, storage, notifier, staged, sent, warnings, change, create }
}

test('mail combines assignment and state per member, excluding the actor, previous owner and unrelated edits', async (t) => {
  const { store, storage, notifier, staged, sent, warnings, change, create } = setup(t)
  const people = store.getMembers()
  people.find((m) => m.id === 4).role = '测试工程师'
  store.set('members', people)
  const id = create(2)
  const targets = [{ id, rev: 1 }]
  for (const actor of [3, 4, 5, 6]) change({ kind: 'watch', actor, targets, watch: true })
  change({ kind: 'edit', actor: 4, targets, fields: { state: 1, owner: 3 } })
  change({ kind: 'edit', actor: 4, targets: [{ id, rev: 2 }], fields: { owner: 3, title: '私密更正' } })
  change({ kind: 'edit', actor: 4, targets: [{ id, rev: 3 }], fields: { owner: 4 } })
  create(1)
  storage.recipient = async (member) => ({ ...recipient(member), status: member !== 6 })
  notifier.enqueue([...staged, ...staged])
  assert.deepEqual(sent, [])
  await tick()
  assert.deepEqual(sent.map(({ to, subject }) => [to, subject]), [
    ['2@example.org', 'SibTrack · SIB-1 已指派给你'],
    ['3@example.org', 'SibTrack · SIB-1 已指派给你，状态：待处理 → 处理中'],
    ['1@example.org', 'SibTrack · SIB-1 状态：待处理 → 处理中'],
    ['5@example.org', 'SibTrack · SIB-1 状态：待处理 → 处理中'],
  ])
  assert.ok(sent.every(({ text, revision }) => text.endsWith('https://tracker.test/team#1') && revision === 8))
  assert.doesNotMatch(JSON.stringify([staged, sent]), /私密|成员/)
  assert.deepEqual(warnings, [])
})

test('only newly added owners receive assignment mail, including when the first owner stays', async (t) => {
  const { notifier, staged, sent, change } = setup(t)
  const id = change({ kind: 'create', fields: { title: '多人指派', owners: [1, 2, 3] } })
  const edit = (rev, fields) => change({ kind: 'edit', targets: [{ id, rev }], fields })
  edit(1, { owners: [1, 2, 3] })
  edit(1, { owners: [1, 3, 4], state: 1 })
  edit(2, { owners: [4, 3] })
  notifier.enqueue(staged)
  await tick()
  assert.deepEqual(sent.map(({ to, subject }) => [to, subject]), [
    ['2@example.org', 'SibTrack · SIB-1 已指派给你'],
    ['3@example.org', 'SibTrack · SIB-1 已指派给你'],
    ['3@example.org', 'SibTrack · SIB-1 状态：待处理 → 处理中'],
    ['4@example.org', 'SibTrack · SIB-1 已指派给你，状态：待处理 → 处理中'],
  ])
})

test('mentions respect the real target project, exact names and separate comments at the same revision', async (t) => {
  const { store, notifier, staged, sent, change, create } = setup(t)
  const members = store.getMembers()
  members[2].projects = [2]
  store.set('members', members)
  const id = create(0), second = create(0, 2)
  staged.length = 0
  const comment = { kind: 'comment', project: 2, targets: [{ id }, { id: second }] }
  change({ ...comment, text: 'person@成员4.com @成员5A @成员1 @成员6-abc' })
  assert.deepEqual(staged, [])
  change({ ...comment, text: '私密评论：请@成员2、@成员3 和 @成员2 查看' })
  change({ ...comment, targets: [{ id }], text: '@成员2 另一条私密评论' })
  assert.deepEqual(staged, [
    { id, project: 1, rev: 1, mentioned: [2] },
    { id: second, project: 2, rev: 1, mentioned: [2, 3] },
    { id, project: 1, rev: 1, mentioned: [2] },
  ])
  const groups = []
  const feishu = createFeishuNotifier(JSON.stringify([{
    projects: [1, 2], webhook: 'https://open.feishu.cn/open-apis/bot/v2/hook/mock-only',
  }]), { request: async (_, { body }) => {
    groups.push(JSON.parse(body).content.text)
    return Response.json({ code: 0 })
  } })
  t.after(feishu.close)
  feishu.enqueue([...staged, { id, project: 1, rev: 1, created: true }])
  notifier.enqueue(staged)
  await tick()
  assert.deepEqual(groups, ['SIB-1 新建缺陷'])
  assert.deepEqual(sent.map(({ to }) => to), ['2@example.org', '2@example.org', '3@example.org', '2@example.org'])
  assert.ok(sent.every(({ text }) => text.includes('评论中提到了你') && !text.includes('私密')))
})

test('mail applies each preference independently and labels non-legacy workflow states', async (t) => {
  const { storage, mail, notifier, sent } = setup(t)
  mail.settings = async () => ({ ...settings, origin: '' })
  storage.recipient = async (id) => ({ ...recipient(id), assigned: id !== 2, status: id !== 1, mentioned: false })
  const event = { project: 1, rev: 3, fromState: 2, toState: 3, workflow: 'kanban', statusRecipients: [1, 2] }
  notifier.enqueue([
    { ...event, id: 1, assignedTo: 1 },
    { ...event, id: 2, assignedTo: 2 },
    { project: 1, id: 2, rev: 3, mentioned: [1, 2] },
  ])
  await tick()
  assert.deepEqual(sent.map(({ text }) => text), [
    'SIB-1 已指派给你', 'SIB-1 状态：已修复 → 已发布', 'SIB-2 状态：已修复 → 已发布',
  ])
})

test('mail skips disabled settings, rechecks access while draining and isolates delivery failures', async (t) => {
  const { storage, mail, notifier, sent, warnings } = setup(t)
  const event = { project: 1, id: 2, rev: 1, mentioned: [1, 2, 3] }
  const checked = []
  const blocked = Promise.withResolvers()
  let revoked = false
  storage.recipient = async (id, project) => {
    checked.push([id, project])
    if (id !== 2 || !revoked) return recipient(id)
  }
  mail.send = async ({ to }) => {
    sent.push(to)
    if (sent.length === 1) return blocked.promise
  }
  for (const flags of [{ enabled: false }, { keyReady: false }, { hasPassword: false }]) {
    mail.settings = async () => ({ ...settings, ...flags })
    notifier.enqueue([event])
    await tick()
  }
  assert.deepEqual(checked, [])
  mail.settings = async () => settings
  notifier.enqueue([event])
  await tick()
  assert.deepEqual(checked, [[1, 1]])
  revoked = true
  blocked.reject(Error('SMTP secret 1@example.org'))
  await tick()
  assert.deepEqual(checked, [[1, 1], [2, 1], [3, 1]])
  assert.deepEqual(sent, ['1@example.org', '3@example.org'])
  assert.deepEqual(warnings, [['邮件通知：投递失败']])
})

test('workspace policies filter before merging and render only the eligible custom templates', async (t) => {
  const { mail, storage, notifier, sent } = setup(t)
  const policies = structuredClone(defaultPolicies)
  policies.mentioned.enabled = false
  Object.assign(policies.assigned, { trigger: 'change', subject: '{{发件人}} 分派 {{缺陷编号}}', body: '请处理', link: false })
  Object.assign(policies.status, { trigger: 'accept', subject: '已验收', body: '{{原状态}} → {{新状态}}' })
  mail.settings = async () => ({ ...settings, policies, senderName: '研发团队' })
  storage.recipient = async id => ({ ...recipient(id), status: id !== 2 })
  const event = { id: 7, project: 1, rev: 2, assignedTo: 1, statusRecipients: [1], fromState: 2, toState: 3 }
  notifier.enqueue([
    { id: 7, project: 1, rev: 1, created: true, assignedTo: 1 },
    { id: 7, project: 1, rev: 1, mentioned: [1] },
    event,
    { ...event, id: 8, toState: 1 },
    { ...event, id: 9, assignedTo: 2, statusRecipients: [2] },
  ])
  await tick()
  assert.deepEqual(sent.map(({ subject, text }) => [subject, text]), [
    ['研发团队 分派 SIB-7 / 已验收', '请处理\n\n待验证 → 已关闭\n\n查看缺陷：https://tracker.test/team#7'],
    ['研发团队 分派 SIB-8', '请处理'],
    ['研发团队 分派 SIB-9', '请处理'],
  ])
  policies.assigned.enabled = false
  policies.status.trigger = 'reopen'
  notifier.enqueue([{ ...event, rev: 3, fromState: 3, toState: 0 }])
  await tick()
  assert.equal(sent[3].subject, '已验收')
  assert.match(sent[3].text, /已关闭 → 待处理/)
})

test('mail bounds queued recipients and closing drops pending deliveries', async (t) => {
  const { storage, notifier, sent, warnings } = setup(t)
  const pending = Promise.withResolvers()
  storage.recipient = () => pending.promise
  const event = { project: 1, id: 1, rev: 1, mentioned: Array.from({ length: 501 }, (_, i) => i + 1) }
  notifier.enqueue([event])
  await tick()
  notifier.close()
  pending.resolve(recipient(1))
  notifier.enqueue([event])
  await tick()
  assert.deepEqual(sent, [])
  assert.deepEqual(warnings, [['邮件通知：队列已满，已丢弃超量通知']])
})

test('subscription filtering precedes routing and only reminders with matching targets merge', async t => {
  const { mail, notifier, sent } = setup(t)
  const routes = { reminders: 'p-team', status: 'a-qa' }
  mail.settings = async () => ({ ...settings, routing: { routes } })
  const event = { id: 9, project: 1, rev: 1, fromState: 0, toState: 1, assignedTo: 2, statusRecipients: [2] }
  notifier.enqueue([event])
  await tick()
  assert.deepEqual(sent.map(m => m.subject), ['SibTrack · SIB-9 已指派给你', 'SibTrack · SIB-9 状态：待处理 → 处理中'])
  routes.status = 'p-team'
  notifier.enqueue([{ ...event, rev: 2 }])
  await tick()
  assert.equal(sent.length, 3)
  assert.match(sent[2].subject, /指派.*状态/)
})
