import test from 'node:test'
import assert from 'node:assert/strict'
import {
  advance,
  appendMention,
  relevance,
  relevant,
} from '../../web/client/features/notifications/notifications.mjs'
import { fixtureStore } from '../fixtures/store.mjs'

test('granting access establishes a baseline for previously hidden histories', (t) => {
  const { db, me, create, comment } = setUp(t)
  const prefs = { mode: 'all', preview: true }
  const hidden = advance(null, { projects: [], issues: [] }, me, prefs)
  const id = create(me.id)
  const newlyGranted = advance(hidden.cursor, db.snapshot(), me, prefs)
  assert.equal(newlyGranted.message, undefined)
  comment(id, '授权后新增')
  assert.equal(advance(newlyGranted.cursor, db.snapshot(), me, prefs).message.issue, id)
})

function setUp(t) {
  const db = fixtureStore()
  t.after(() => db.close())
  const { members } = db.snapshot()
  const [me, other] = members
  let before = null
  function next(mode = 'all', member = me, preview = true) {
    const { message, cursor } = advance(before, db.snapshot(), member, { mode, preview })
    before = cursor
    return message
  }
  function create(owner = other.id) {
    return db.mutate({
      kind: 'create',
      project: 2,
      actor: other.id,
      fields: { owner, title: '结算页面金额未更新' },
    })
  }
  function comment(id, text, actor = other.id) {
    db.mutate({ kind: 'comment', targets: [{ id }], text, actor })
  }
  return { me, other, db, next, create, comment }
}

test('no history on startup, identity changes, replays or following an issue', (t) => {
  const { next, create, comment, me, other, db } = setUp(t)
  assert.equal(next(), undefined)
  const id = create()
  comment(id, '和我无关')
  assert.equal(next(), undefined)
  db.mutate({ kind: 'watch', targets: [{ id }], actor: me.id, watch: true })
  assert.equal(next(), undefined)
  comment(id, '我自己的评论', me.id)
  assert.equal(next(), undefined)
  comment(id, '新进展')
  assert.equal(next().issue, id)
  assert.equal(next(), undefined)
  assert.equal(next('all', other), undefined)
  assert.equal(next(), undefined)
})

test('direct mode delivers new assignments and mentions, not every subsequent update', (t) => {
  const { me, db, next, create, comment } = setUp(t)
  next()
  const id = create()
  comment(id, '@' + me.name + ' 请看')
  assert.match(next('direct').title, /提到/)
  db.mutate({ kind: 'edit', actor: 2, targets: [{ id, rev: 1 }], fields: { owner: me.id } })
  assert.equal(next('direct').issue, id)
  comment(id, '一般更新')
  assert.equal(next('direct'), undefined)
  const assigned = create(me.id)
  assert.equal(next('direct').issue, assigned)
})

test('a secondary owner receives direct assignments once and subsequent related activity', (t) => {
  const { me, other, db, next, comment } = setUp(t)
  next()
  const id = db.mutate({ kind: 'create', actor: other.id, project: 2,
    fields: { title: '联合处理', owners: [other.id, me.id] } })
  assert.equal(next('direct').issue, id)
  db.mutate({ kind: 'edit', actor: other.id, targets: [{ id, rev: 1 }], fields: { owners: [me.id, 3] } })
  assert.equal(next('direct'), undefined)
  comment(id, '进度')
  assert.equal(next().issue, id)
})

test('inbox and direct notifications require a complete, literal mention', (t) => {
  const { me, other, db, next, create, comment } = setUp(t)
  const id = create()
  const issue = db.snapshot().issues.find((i) => i.id === id)
  next('direct')
  for (const [name, text, expected] of [
    ['王琳', '@王琳琳 请看', false],
    ['王琳', 'person@王琳.com', false],
    ['王琳', 'person@王琳', false],
    ['王琳', '邮箱：用户@王琳.com', false],
    ['王琳', '@王琳2 @王琳_A @王琳A', false],
    ['王琳', '@王琳', true],
    ['王琳', '请帮忙@王琳 看一下', true],
    ['王琳', '（@王琳），请确认。', true],
    ['王琳', '@王琳琳、@王琳！', true],
    ['王琳', 'person@王琳.com\n@王琳\n请看', true],
    ['Ann', 'Hi, @Ann! Thanks.', true],
    ['Ann', '(@Ann), @Bob.', true],
    ['Ann', '@Anna @Ann.Smith @Ann-Marie', false],
    ['A.+[QA](1)', '@A.+[QA](1).', true],
    ['A.+[QA](1)', '@AbQ1 请看', false],
  ]) {
    const member = { ...me, name }
    const event = { user: other.id, text }
    assert.equal(relevance(issue, event, member), expected ? 'mention' : undefined, text)
    assert.equal(relevant(issue, event, member), expected, text)
    comment(id, text)
    const message = next('direct', member)
    if (expected) assert.match(message?.title, /提到了你/, text)
    else assert.equal(message, undefined, text)
  }
})

test('mentions take precedence over related activity and exclude my own comments', () => {
  const member = { id: 1, name: '吴丽' }
  const issue = { owner: member.id, followers: [] }
  const text = '请@吴丽 确认'
  assert.equal(relevance(issue, { user: 2, text }, member), 'mention')
  assert.equal(relevance(issue, { user: 1, text }, member), undefined)
  assert.equal(relevance(issue, { user: 2, text: '@吴丽丽 确认' }, member), 'related')
  assert.equal(relevance(issue, { user: 2, action: '分配给 @吴丽' }, member), 'related')
})

test('the picker separates email-like prefixes and preserves Chinese text and whitespace', () => {
  const member = { id: 1, name: '王琳' }
  for (const [prefix, expected] of [
    ['', '@王琳 '],
    ['请', '请@王琳 '],
    ['FYI', 'FYI @王琳 '],
    ['SIB-1', 'SIB-1 @王琳 '],
    ['@同事 ', '@同事 @王琳 '],
  ]) {
    const text = appendMention(prefix, member.name)
    assert.equal(text, expected)
    assert.equal(relevant({ followers: [] }, { user: 2, text: text.trim() }, member), true)
  }
})

test('following keeps ordinary comments relevant without turning them into direct mentions', (t) => {
  const { me, other, db, next, create, comment } = setUp(t)
  const id = create()
  db.mutate({ kind: 'watch', targets: [{ id }], actor: me.id, watch: true })
  const issue = db.snapshot().issues.find((i) => i.id === id)
  next('direct')
  const text = '@' + me.name + '0 请看'
  assert.equal(relevant(issue, { user: other.id, text }, me), true)
  comment(id, text)
  assert.equal(next('direct'), undefined)
  comment(id, 'person@' + me.name + '.com')
  assert.match(next().title, /发表了评论/)
  const self = '@' + me.name
  assert.equal(relevant(issue, { user: me.id, text: self }, me), false)
  comment(id, self, me.id)
  assert.equal(next('direct'), undefined)
})

test('muting advances the cursor, privacy hides content and batches collapse', (t) => {
  const { next, create, comment, me } = setUp(t)
  next()
  const id = create(me.id)
  assert.equal(next('off'), undefined)
  assert.equal(next(), undefined)
  comment(id, '订单明细')
  const message = next('all', me, false)
  assert.equal(message.issue, id)
  assert.doesNotMatch(message.body + message.title, /结算|订单|SIB-|成员2/)
  create(me.id)
  create(me.id)
  const batch = next()
  assert.equal(batch.issue, 0)
  assert.match(batch.body, /2 条/)
})
