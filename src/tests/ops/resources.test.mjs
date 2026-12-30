import test from 'node:test'
import assert from 'node:assert/strict'
import { linuxDisks, linuxNetwork, rates, windowsRates } from '../../api/monitor/io.mjs'
import { aggregate, cpuLoad, statistics } from '../../api/monitor/resources.mjs'

test('CPU uses elapsed ticks; normalize the process to the same whole-host scale', () => {
  const before = { time: 1000, usage: { user: 100, system: 200 }, cores: [{ total: 500, idle: 250 }, { total: 100, idle: 60 }] }
  const now = { time: 2000, usage: { user: 400100, system: 100200 }, cores: [{ total: 600, idle: 270 }, { total: 200, idle: 140 }] }
  assert.deepEqual(cpuLoad(undefined, now), { cpu: null, service: null, loads: [null, null] })
  assert.deepEqual(cpuLoad(before, now), { cpu: 50, service: 25, loads: [80, 20] })
  assert.deepEqual(cpuLoad(now, now), { cpu: null, service: null, loads: [null, null] })
})

test('I/O rates ignore new, reset, loopback and stacked devices without losing other traffic', () => {
  const net = linuxNetwork([
    '  lo: 100 0 0 0 0 0 0 0 200 0 0 0 0 0 0 0',
    'eth0: 900 0 0 0 0 0 0 0 500 0 0 0 0 0 0 0',
    'eth1: 200 0 0 0 0 0 0 0 100 0 0 0 0 0 0 0',
    'eth2: 500 0 0 0 0 0 0 0 100 0 0 0 0 0 0 0',
  ].join('\n'))
  assert.equal(net.size, 3)
  const before = new Map([['eth0', [300, 200]], ['eth1', [500, 200]]])
  assert.deepEqual(rates(before, net, 1.5), [400, 200])
  assert.deepEqual(rates(net, net, 2), [0, 0])
  assert.deepEqual(rates(null, net, 2), [null, null])
  assert.deepEqual(rates(net, new Map([['eth0', [0, 0]], ['eth1', [0, 0]]]), 2), [null, null])
  const disks = linuxDisks(['nvme0n1', 'nvme0n1p1', 'sda', 'sda1', 'loop0', 'dm-3']
    .map(name => '8 0 ' + name + ' 1 0 10 1 2 0 30 1 0 0 1').join('\n'))
  assert.deepEqual([...disks], [['nvme0n1', [5120, 15360]], ['sda', [5120, 15360]]])
})

test('Windows counter reader sums all adapters and skips non-numeric rows', () => {
  assert.deepEqual(windowsRates('"date","10.0","20.0","30.0","1.0","40.0","2.0"'), [10, 20, 31, 42])
  assert.deepEqual(windowsRates('"date","10,1","2","0","1"'), [10.1, 2, 0, 1])
  assert.equal(windowsRates('"date","label","label","label","label"'), undefined)
  assert.equal(windowsRates('unavailable'), undefined)
  assert.equal(windowsRates('"date","10"," ","0","1"'), undefined)
})

test('history buckets ignore missing samples without converting gaps to zero', () => {
  const samples = [
    { time: 5000, values: { cpu: null, receive: null } },
    { time: 10000, values: { cpu: 5, receive: 0 } },
    { time: 15000, values: { cpu: 25, receive: 50 } },
    { time: 60000, values: { cpu: 50, receive: null } },
  ]
  const [first, last] = aggregate(samples, 20000)
  assert.equal(first.time, 15000)
  assert.equal(first.avg.cpu, 15)
  assert.equal(first.peak.cpu, 25)
  assert.equal(first.avg.receive, 25)
  assert.equal(last.time, 60000)
  assert.equal(last.peak.receive, null)
  assert.equal(last.avg.receive, null)
  assert.equal(aggregate(samples, 5000).length, samples.length)
  const summary = statistics(samples)
  assert.equal(summary.avg.cpu, 26.67)
  assert.equal(summary.peakAt.cpu, 60000)
  assert.equal(summary.peakAt.receive, 15000)
  assert.equal(summary.peakAt.read, null)
})
