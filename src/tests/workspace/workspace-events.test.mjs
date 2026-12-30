import assert from 'node:assert/strict'
import { setImmediate as flush, setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { openWorkspaceEvents } from '../../api/sync/workspace-events.mjs'

async function until(condition) {
  const deadline = Date.now() + 3000
  while (!condition()) {
    assert.ok(Date.now() < deadline, 'timed out waiting for event')
    await delay(5)
  }
}

test('local transport needs no database or broker and passes no business payload', async () => {
  const events = []
  const bus = await openWorkspaceEvents({ notify: (...args) => events.push(args) })
  bus.broadcast({ title: 'private' })
  await bus.close()
  bus.broadcast()
  assert.deepEqual(events, [[]])
})

test('chat hints stay separate from workspace sync and only expose the instance to peers', async (t) => {
  const hints = [], local = [], remote = [], subscriptions = new Set()
  const transport = {
    version: () => 1,
    listen(fn) {
      subscriptions.add(fn)
      return () => subscriptions.delete(fn)
    },
    publish(hint) {
      hints.push(hint)
      for (const receive of subscriptions) receive(hint)
    },
  }
  const buses = await Promise.all([local, remote].map((results) =>
    openWorkspaceEvents({ transport, notify: assert.fail, notifyChat: (...args) => results.push(args) })))
  t.after(() => Promise.all(buses.map((bus) => bus.close())))
  buses[0].chat(17, [23, 41], 151)
  await flush()
  assert.match(hints[0], /^chat:[a-f0-9-]{36}$/)
  assert.equal(hints.length, 1)
  assert.deepEqual(local, [[17, [23, 41], 151]])
  assert.deepEqual(remote, [[]])
})

test('two subscribers: echoes, duplicate and stale hints do not cause extra fanout or publish loops', async (t) => {
  const subscriptions = new Set()
  const payloads = []
  let version = 0
  const transport = {
    version: () => version,
    listen(fn) {
      subscriptions.add(fn)
      return () => subscriptions.delete(fn)
    },
    publish(origin) {
      payloads.push(origin)
      for (const fn of subscriptions) {
        fn(origin)
        fn(origin)
      }
    },
  }
  const counts = [0, 0]
  const buses = await Promise.all(counts.map((_, i) =>
    openWorkspaceEvents({ transport, notify: () => counts[i]++ }),
  ))
  t.after(() => Promise.all(buses.map((bus) => bus.close())))
  await flush()
  version++
  buses[0].broadcast({ title: 'private' })
  await flush()
  assert.deepEqual(counts, [1, 1])
  assert.match(payloads[0], /^[a-f0-9-]{36}$/)
  version++
  buses[1].broadcast()
  await flush()
  for (const fn of subscriptions) fn(payloads[0])
  await flush()
  assert.deepEqual(counts, [2, 2])
  assert.equal(payloads.length, 2)
  assert.notEqual(payloads[0], payloads[1])
  await Promise.all(buses.map((bus) => bus.close()))
  assert.equal(subscriptions.size, 0)
})

test('reconnect checks the gap after LISTEN, even on initial failure and without a new write', async (t) => {
  let version = 0, calls = 0, disconnect, stopped = 0, notices = 0
  let chatRefreshes = 0
  const bus = await openWorkspaceEvents({
    retryMs: 10,
    pollMs: 60000,
    warn() {},
    transport: {
      version: () => version,
      listen(_onMessage, onDisconnect) {
        if (++calls === 1) throw Error('offline')
        disconnect = onDisconnect
        return () => stopped++
      },
    },
    notify: () => notices++,
    notifyChat: () => { chatRefreshes++ },
  })
  t.after(() => bus.close())
  version++
  await until(() => notices === 1)
  disconnect()
  disconnect()
  version += 3
  await until(() => notices === 2)
  assert.equal(chatRefreshes, 2)
  assert.equal(calls, 3)
  await bus.close()
  disconnect()
  await delay(40)
  assert.equal(calls, 3)
  assert.equal(stopped, 1)
})

test('a failed publish and lost hints are repaired by polling; failed reads do not advance the cursor', async (t) => {
  let version = 0, notices = 0, fail = false
  const warnings = []
  const bus = await openWorkspaceEvents({
    pollMs: 10,
    warn: (message) => warnings.push(message),
    transport: {
      version() {
        if (fail) throw Error('private')
        return version
      },
      listen: () => () => {},
      publish: async () => { throw Error('private') },
    },
    notify: () => notices++,
  })
  t.after(() => bus.close())
  await flush()
  version++
  fail = true
  bus.broadcast()
  await flush()
  assert.equal(notices, 0)
  assert.ok(warnings.length >= 2)
  assert.ok(!warnings.join('').includes('private'))
  fail = false
  await until(() => notices === 1)
  version++
  await until(() => notices === 2)
  await bus.close()
  version++
  await delay(35)
  assert.equal(notices, 2)
})

test('a hint arriving during a version read schedules a trailing read, not a parallel one', async (t) => {
  const blocked = Promise.withResolvers()
  let signal, reads = 0, notices = 0
  const bus = await openWorkspaceEvents({
    transport: {
      version: () => [0, blocked.promise, 1][reads++],
      listen(fn) { signal = fn; return () => {} },
    },
    notify: () => notices++,
  })
  t.after(() => bus.close())
  await flush()
  signal()
  signal()
  await flush()
  assert.equal(reads, 2)
  blocked.resolve(0)
  await flush()
  assert.equal(reads, 3)
  assert.equal(notices, 1)
})

test('closing during subscription releases the late connection without delivering events', async () => {
  const blocked = Promise.withResolvers()
  let stopped = 0, notices = 0, signal
  const bus = await openWorkspaceEvents({
    transport: {
      version: () => 0,
      listen(fn) { signal = fn; return blocked.promise },
    },
    notify: () => notices++,
  })
  const closed = bus.close()
  blocked.resolve(() => stopped++)
  await closed
  signal()
  await flush()
  assert.equal(stopped, 1)
  assert.equal(notices, 0)
})
