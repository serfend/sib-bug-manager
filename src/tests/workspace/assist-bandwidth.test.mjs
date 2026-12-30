import { test } from 'node:test'
import assert from 'node:assert/strict'
import { adapt, encoding, initial, parameters } from '../../web/client/features/chat/assist-bandwidth.mjs'

function repeat(state, count, sample) {
  for (let i = 0; i < count; i++) state = adapt(state, sample)
  return state
}

test('automatic bandwidth protection caps every preset without upscaling a small window', () => {
  for (const mode of ['auto', 'detail', 'smooth', 'saver']) {
    const base = encoding(mode)
    assert.ok(base.kbps <= 5200)
    for (let level = 1; level <= 4; level++) {
      const next = encoding(mode, level)
      assert.ok(next.kbps <= base.kbps && next.frames <= base.frames && next.edge <= base.edge)
    }
    assert.equal(encoding(mode, 4).kbps, 720)
  }
  const target = encoding('auto')
  assert.deepEqual(parameters({ getSettings: () => ({ width: 3840, height: 2160 }) }, target),
    { maxBitrate: 4600000, maxFramerate: 22, scaleResolutionDownBy: 2 })
  assert.equal(parameters({ getSettings: () => ({ width: 900, height: 600 }) }, target).scaleResolutionDownBy, 1)
})

test('a static document, absent counters and a transient spike do not blur the screen', () => {
  const quiet = repeat(initial, 60, { available: 440, kbps: 45, bandwidth: true })
  assert.equal(quiet.level, 0)
  const rising = [1100, 1600, 2200, 2800, 3700, 5100].reduce((s, available) =>
    adapt(s, { available, kbps: available * .9 }), quiet)
  assert.equal(rising.level, 0)
  assert.equal(adapt(adapt(quiet, { loss: .04, queue: 160 }), {}).level, 0)
  const constrained = repeat(initial, 2, { queue: 155, available: 7200 })
  assert.equal(constrained.level, 1)
  assert.equal(encoding('auto', constrained.level).edge, 1920)
  assert.equal(repeat(initial, 2, { cpu: true }).level, 1)
})

test('bandwidth collapse works without a browser limitation flag, recovery is gradual', () => {
  const normal = adapt(initial, { kbps: 4400, available: 8200, rtt: 60 })
  const drop = adapt(normal, { kbps: 1850, available: 2000, rtt: 98 })
  assert.equal(drop.level, 3)
  assert.equal(encoding('detail', drop.level).kbps, 1300)
  assert.equal(encoding('smooth', drop.level).kbps, 1300)
  assert.equal(encoding('saver', drop.level).kbps, 1200)
  assert.equal(repeat(drop, 30, { kbps: 1250, available: 1360 }).level, 3)
  const good = { available: 9400, kbps: 1300, rtt: 55, loss: 0, queue: 8 }
  const held = repeat(drop, 4, good)
  assert.equal(held.level, 3)
  assert.equal(adapt(held, good).level, 2)
  assert.equal(repeat(drop, 15, good).level, 0)
})

test('severe packet loss steps down quickly but cannot drive limits below the floor', () => {
  const severe = { loss: .12, queue: 350 }
  const drop = adapt(initial, severe)
  assert.equal(drop.level, 2)
  assert.equal(adapt(drop, severe).level, 2)
  assert.equal(repeat(drop, 40, severe).level, 4)
  assert.equal(encoding('auto', 4).kbps, 720)
})
