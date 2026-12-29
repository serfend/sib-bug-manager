import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixtureStore } from '../fixtures/store.mjs'
import { sqliteSyncSource } from '../../api/sqlite/sync-source.mjs'
import { committedChange, createWorkspaceSync } from '../../api/sync/workspace-sync.mjs'
import { createSyncClient, watchWorkspace } from '../../web/client/core/workspace-sync.mjs'

function fixture(t, options) {
  const store = fixtureStore(':memory:', 110)
  t.after(() => store.close())
  const source = sqliteSyncSource(store)
  const sync = createWorkspaceSync(source, options)
  function write(input) {
    const result = store.mutate(input)
    sync.record(committedChange(input, result))
    return result
  }
  return { store, source, sync, write }
}

function clientFor(t, request) {
  const state = { updates: [], online: [], expired: 0 }
  const client = createSyncClient({
    request,
    publish: (data) => state.updates.push(data),
    online: (value) => state.online.push(value),
    unauthorized: () => state.expired++,
  })
  t.after(client.close)
  return { ...client, state }
}

const query = (path) => Object.fromEntries(new URL(path, 'http://localhost').searchParams)

test('paged bootstrap resumes after interruption, then catches up without publishing partial counts', async (t) => {
  const { store, sync, write } = fixture(t)
  const paths = []
  let created
  const client = clientFor(t, async (path) => {
    paths.push(path)
    if (paths.length === 2) throw Error('offline')
    const response = await sync.read(undefined, { ...query(path), limit: 7 })
    if (paths.length === 1) {
      created = write({ kind: 'create', actor: 1, project: 1, fields: { title: 'between pages' } })
      write({ kind: 'comment', actor: 1, targets: [response.issues[0]], text: 'changed on first page' })
      write({ kind: 'watch', actor: 1, targets: [{ id: created }], watch: false })
      write({ kind: 'seen', actor: 1 })
      store.set('members', [...store.getMembers(), { id: 9, name: '李新', role: '开发工程师', projects: [1] }])
      sync.record({ directory: true })
      write({ kind: 'project', actor: 1, name: '同步' })
      write({ kind: 'rename', actor: 1, project: 2, name: '更名' })
    }
    return Response.json(response)
  })
  await client.refresh()
  assert.deepEqual(client.state.updates, [])
  await client.refresh()
  assert.equal(paths[1], paths[2])
  assert.deepEqual(client.state.online, [false, true])
  const complete = JSON.parse(JSON.stringify({ ...store.snapshot(), teamOnly: true }))
  assert.deepEqual(client.state.updates, [complete])
  assert.equal(complete.issues[0].id, created)
  await client.refresh()
  assert.equal(client.state.updates.length, 1)
})

test('a same-scope reset keeps the complete snapshot through interruption and resumes at the last page', async (t) => {
  const { sync, store, write } = fixture(t)
  const actor = store.getMembers()[1]
  const paths = []
  const client = clientFor(t, async (path) => {
    paths.push(path)
    if (paths.length === 4) throw Error('interrupted')
    return Response.json(await sync.read(actor, { ...query(path), limit: paths.length === 1 ? 200 : 40 }))
  })
  await client.refresh()
  const original = structuredClone(client.state.updates[0])
  const id = write({ kind: 'create', actor: actor.id, project: 1, fields: { title: 'after restart' } })
  sync.record()
  await client.refresh()
  assert.deepEqual(client.state.updates, [original])
  await client.refresh()
  assert.equal(paths[3], paths[4])
  assert.deepEqual(client.state.online, [true, false, true])
  assert.equal(client.state.updates.length, 2)
  assert.deepEqual(client.state.updates[0], original)
  assert.deepEqual(client.state.updates[1].issues.map((i) => i.id), [id, ...original.issues.map((i) => i.id)])
})

const snapshot = {
  actor: 1, members: [{ id: 1, role: '开发工程师' }], projects: [{ id: 1 }, { id: 2 }],
  issues: [{ id: 2, project: 2 }, { id: 1, project: 1 }],
}
const restart = {
  type: 'reset', ...snapshot, cursor: 'b', more: true, issues: [{ id: 3, project: 1 }],
}

function resyncClient(t, ...responses) {
  responses.unshift({ type: 'reset', cursor: 'a', ...snapshot })
  return clientFor(t, async () => {
    const next = responses.shift()
    if (!next) throw Error('interrupted')
    return next instanceof Response ? next : Response.json(next)
  })
}

test('a second reset discards partial pages and applies a new role to the last complete rows', async (t) => {
  const members = [{ id: 1, role: '观察员' }]
  const projects = snapshot.projects.toReversed()
  const issues = [{ id: 5, project: 2 }, { id: 4, project: 1 }]
  const client = resyncClient(t,
    restart,
    { type: 'page', cursor: 'c', more: true, issues: [{ id: 2, project: 2 }] },
    { ...restart, cursor: 'd', members, projects, issues: issues.slice(0, 1) },
    null,
    { type: 'page', cursor: 'e', issues: issues.slice(1) },
  )
  await client.refresh()
  await client.refresh()
  const locked = { ...snapshot, members, projects }
  assert.deepEqual(client.state.updates, [snapshot, locked])
  await client.refresh()
  assert.deepEqual(client.state.updates, [snapshot, locked, { ...locked, issues }])
})

test('repeated same-scope resets keep the last complete rows until the legacy fallback completes', async (t) => {
  const complete = { ...snapshot, issues: [...restart.issues, ...snapshot.issues] }
  const client = resyncClient(t, restart, { ...restart, cursor: 'c' }, { ...restart, cursor: 'd' }, complete)
  await client.refresh()
  await client.refresh()
  assert.deepEqual(client.state.updates, [snapshot, complete])
})

test('a reset that changes or cannot confirm the retained scope clears it before the next page', async (t) => {
  for (const change of [
    { actor: 2, members: [{ id: 2, role: '开发工程师' }] },
    { projects: [{ id: 2 }] },
    { projects: [{ id: 1 }, { id: 3 }] },
    { actor: undefined },
    { projects: undefined },
    { projects: [{ id: 1 }, {}] },
    { members: undefined },
    { members: [] },
    { members: [{ id: 1 }] },
  ]) {
    const client = resyncClient(t, restart, null, { ...restart, cursor: 'c', ...change }, null)
    await client.refresh()
    await client.refresh()
    assert.deepEqual(client.state.updates, [snapshot])
    await client.refresh()
    assert.deepEqual(client.state.updates, [snapshot, undefined], JSON.stringify(change))
  }
})

test('401 while replacing a retained snapshot clears it and stops retries', async (t) => {
  const client = resyncClient(t, restart, new Response(null, { status: 401 }))
  await client.refresh()
  await client.refresh()
  await client.refresh()
  assert.deepEqual(client.state.updates, [snapshot, undefined])
  assert.equal(client.state.expired, 1)
  assert.deepEqual(client.state.online, [true])
})

test('delta reads distinct changed issues only; seen, directory and empty polls read none', async (t) => {
  const { store, source, sync, write } = fixture(t)
  const { cursor, issues } = await sync.read(undefined, { limit: 200 })
  const targets = issues.slice(0, 2)
  const ids = []
  source.page = () => assert.fail('unexpected bootstrap')
  source.getIssue = (id) => {
    ids.push(id)
    return store.getIssue(id)
  }
  assert.throws(() => write({
    kind: 'edit', actor: 1, fields: { title: 'no partial writes' },
    targets: [targets[0], { ...targets[1], rev: 0 }],
  }), { status: 409 })
  assert.deepEqual(await sync.read(undefined, { cursor }), { type: 'delta', cursor })
  write({ kind: 'seen', actor: 1 })
  const seen = await sync.read(undefined, { cursor })
  assert.deepEqual(seen.seen, store.snapshot().seen)
  assert.equal(seen.issues, undefined)
  write({ kind: 'rename', actor: 1, project: 1, name: '项目名称' })
  const renamed = await sync.read(undefined, { cursor: seen.cursor })
  assert.equal(renamed.projects[0].name, '项目名称')
  assert.deepEqual(ids, [])
  write({ kind: 'watch', actor: 2, targets, watch: true })
  write({ kind: 'comment', actor: 2, targets, text: 'concurrent' })
  const delta = await sync.read(undefined, { cursor: renamed.cursor })
  assert.deepEqual(ids, targets.map((i) => i.id))
  assert.deepEqual(delta.issues, ids.map(store.getIssue))
  assert.deepEqual(delta.issues.map((i) => i.rev), targets.map((i) => i.rev))
  assert.deepEqual(Object.keys(delta).sort(), ['cursor', 'issues', 'type'])
})

test('cursors cannot cross identities, grants, instance epochs or the journal retention window', async (t) => {
  const { sync, source, write } = fixture(t, { historyLimit: 2 })
  const actor = { id: 2, role: '开发工程师', projects: [1, 2] }
  const { cursor } = await sync.read(actor, { limit: 1 })
  const restricted = { ...actor, projects: [2] }
  const reset = await sync.read(restricted, { cursor })
  assert.equal(reset.type, 'reset')
  assert.ok(reset.issues.length && reset.issues.every((i) => i.project === 2))
  assert.equal((await sync.read({ ...actor, id: 3 }, { cursor })).type, 'reset')
  assert.equal((await sync.read(actor, { cursor: cursor + 'x' })).type, 'reset')
  assert.equal((await createWorkspaceSync(source).read(actor, { cursor })).type, 'reset')
  write({ kind: 'create', actor: 1, project: 1, fields: { title: 'hidden' } })
  write({ kind: 'seen', actor: 1 })
  const hidden = await sync.read(restricted, { cursor: reset.cursor })
  assert.deepEqual(Object.keys(hidden).sort(), ['cursor', 'type'])
  write({ kind: 'seen', actor: 2 })
  assert.equal((await sync.read(actor, { cursor })).type, 'reset')
  sync.record()
  assert.equal((await sync.read(restricted, { cursor: hidden.cursor })).type, 'reset')
})

test('a late response cannot overtake a write; overlapping refreshes share one trailing read', async (t) => {
  const { sync, write } = fixture(t)
  const release = Promise.withResolvers()
  const started = Promise.withResolvers()
  let calls = 0
  const client = clientFor(t, async (path) => {
    const response = await sync.read(undefined, { ...query(path), limit: 200 })
    if (++calls === 1) {
      started.resolve()
      await release.promise
    }
    return Response.json(response)
  })
  const initial = client.refresh()
  await started.promise
  const id = write({ kind: 'create', actor: 1, project: 1, fields: { title: 'late' } })
  const pending = [client.refresh(), client.refresh(), client.refresh()]
  release.resolve()
  await Promise.all([initial, ...pending])
  assert.equal(calls, 2)
  assert.equal(client.state.updates.at(-1).issues[0].id, id)
  assert.notEqual(client.state.updates[0].issues[0].id, id)
})

test('transaction-bound shared journal survives switching instances and resets on a log gap', async (t) => {
  const { source, store } = fixture(t)
  const a = createWorkspaceSync()
  const b = createWorkspaceSync()
  const shared = {
    ...source,
    key: Buffer.alloc(32, 1),
    head: 3000,
    changesSince: async () => assert.fail('no journal read during bootstrap or idle'),
  }
  const first = await a.read(undefined, { limit: 100 }, shared)
  const last = await b.read(undefined, first, shared)
  assert.equal(last.type, 'page')
  assert.equal(last.more, false)
  const { id } = first.issues[0]
  const updated = {
    ...shared,
    head: 3002,
    changesSince: async (sequence) => {
      assert.equal(sequence, 3000)
      return [{ change: { issues: [id] } }, { change: { issues: [id] } }]
    },
    getIssues: async (ids) => {
      assert.deepEqual(ids, [id])
      return ids.map(store.getIssue)
    },
  }
  const delta = await a.read(undefined, last, updated)
  assert.deepEqual(delta.issues, [store.getIssue(id)])
  const idle = await b.read(undefined, delta, { ...shared, head: updated.head })
  assert.deepEqual(idle, { type: 'delta', cursor: delta.cursor })
  const gap = await b.read(undefined, last, { ...updated, changesSince: async () => [] })
  assert.equal(gap.type, 'reset')
})

test('revocation hides old rows immediately, even if the new scope stalls between pages', async (t) => {
  const { sync } = fixture(t)
  let actor = { id: 2, role: '开发工程师', projects: [1, 2] }
  let calls = 0
  const client = clientFor(t, async (path) => {
    if (++calls === 3) throw Error('interrupted')
    return Response.json(await sync.read(actor, { ...query(path), limit: calls === 1 ? 200 : 2 }))
  })
  await client.refresh()
  assert.ok(client.state.updates[0].issues.some((issue) => issue.project === 1))
  actor = { ...actor, projects: [2] }
  await client.refresh()
  assert.equal(client.state.updates.at(-1), undefined)
  await client.refresh()
  const visible = client.state.updates.at(-1)
  assert.ok(visible.issues.length > 2 && visible.issues.every((issue) => issue.project === 2))
})

test('repeated resets during paging fall back to one authorized snapshot', async (t) => {
  const paths = []
  const client = clientFor(t, async (path) => {
    paths.push(path)
    if (path === 'workspace') return Response.json({ issues: [{ id: 1 }] })
    if (paths.length > 3) throw Error('unexpected extra restart')
    return Response.json({ type: 'reset', more: true, cursor: String(paths.length), issues: [] })
  })
  await client.refresh()
  assert.equal(paths.at(-1), 'workspace')
  assert.deepEqual(client.state.updates, [{ issues: [{ id: 1 }] }])
})

test('polling continues across repeated stream errors and successful GETs, and stops on cleanup', (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] })
  let calls = 0
  const stream = { readyState: 0, close() {} }
  const stop = watchWorkspace(() => stream, () => calls++)
  stream.onopen()
  stream.onerror()
  for (let i = 0; i < 5; i++) {
    t.mock.timers.tick(2000)
    stream.onerror()
  }
  assert.equal(calls, 3)
  stream.onmessage()
  stop()
  t.mock.timers.tick(60000)
  assert.equal(calls, 4)
})

test('legacy API fallback, logout and unmount drop obsolete data and requests', async (t) => {
  const paths = []
  const client = clientFor(t, async (path) => {
    paths.push(path)
    if (paths.length === 1) return new Response(null, { status: 404 })
    if (paths.length === 2) return Response.json({ issues: [] })
    return new Response(null, { status: 401 })
  })
  await client.refresh()
  await client.refresh()
  await client.refresh()
  assert.deepEqual(paths, ['sync', 'workspace', 'workspace'])
  assert.deepEqual(client.state.updates, [{ issues: [] }, undefined])
  assert.equal(client.state.expired, 1)
  const pending = Promise.withResolvers()
  const delayed = clientFor(t, () => pending.promise)
  const read = delayed.refresh()
  await Promise.resolve()
  delayed.close()
  pending.resolve(Response.json({ type: 'reset', cursor: 'x', issues: [] }))
  await read
  assert.deepEqual(delayed.state.updates, [])
})
