import * as os from 'node:os'
import { readFile, statfs } from 'node:fs/promises'
import { resolve, parse } from 'node:path'
import { check } from '../workspace/workspace-rules.mjs'
import { createIoReader } from './io.mjs'
import { createHistory, hour, metrics } from './history.mjs'

const interval = 5000
const day = 86400000
const periods = new Map([
  ['5', interval], ['15', interval], ['60', 20000], ['360', 120000], ['1440', 480000],
  ['10080', hour], ['21600', 2 * hour], ['129600', 12 * hour],
])
const round = n => Math.round(n * 100) / 100
const percent = (used, total) => total > 0 && used >= 0 ? Math.min(100, round(100 * used / total)) : null

function cpuTimes() {
  const cpus = os.cpus()
  return {
    model: cpus[0]?.model.trim(),
    cores: cpus.map(({ times }) => ({ total: Object.values(times).reduce((a, b) => a + b), idle: times.idle })),
    usage: process.cpuUsage(),
    time: performance.now(),
  }
}

export function cpuLoad(last, now) {
  const { cores, usage, time } = now
  let elapsed = 0, busy = 0
  const loads = cores.map(({ total, idle }, i) => {
    const previous = last?.cores[i]
    if (!previous || total <= previous.total || idle < previous.idle) return null
    const ticks = total - previous.total
    const work = Math.max(0, ticks - (idle - previous.idle))
    elapsed += ticks
    busy += work
    return percent(work, ticks)
  })
  // Match the host's 0-100 scale even when the service uses several threads.
  const service = last ? percent(usage.user + usage.system - last.usage.user - last.usage.system,
    (time - last.time) * 1000 * cores.length) : null
  return { cpu: percent(busy, elapsed), service, loads }
}

async function freeMemory() {
  if (process.platform === 'linux') {
    // Include reclaimable page cache, as in the "available" column of free.
    const info = await readFile('/proc/meminfo', 'utf8').catch(() => '')
    const available = info.match(/^MemAvailable:\s+(\d+) kB/m)
    if (available) return Number(available[1]) * 1024
  }
  return os.freemem()
}

export function statistics(samples, start = 0, end = samples.length) {
  const avg = {}, peak = {}, peakAt = {}
  for (const key of metrics) {
    let sum = 0, count = 0, max = null, time = null
    for (let j = start; j < end; j++) {
      const value = samples[j].values[key]
      if (value == null) continue
      count++
      sum += value
      if (max === null || value > max) {
        max = value
        time = samples[j].time
      }
    }
    avg[key] = count ? round(sum / count) : null
    peak[key] = max
    peakAt[key] = time
  }
  return { avg, peak, peakAt }
}

export function aggregate(samples, step) {
  if (step === interval) return samples.map(({ time, values }) => ({ time, avg: values }))
  const points = []
  for (let i = 0; i < samples.length;) {
    const start = i, end = (Math.floor(samples[i].time / step) + 1) * step
    while (i < samples.length && samples[i].time < end) i++
    const { avg, peak } = statistics(samples, start, i)
    points.push({ from: samples[start].time, time: samples[i - 1].time, avg, peak })
  }
  return points
}

export function createResourceMonitor(directory, storage) {
  const controller = new AbortController()
  const io = createIoReader(controller.signal)
  const root = resolve(directory)
  const host = {
    platform: ({ win32: 'Windows', darwin: 'macOS', linux: 'Linux' })[process.platform] ?? os.type(),
    arch: os.arch(), volume: process.platform === 'win32' ? parse(root).root.slice(0, 2) : '',
  }
  const samples = [], cache = new Map()
  const history = createHistory(storage)
  let latest, lastCpu, pending
  async function collect() {
    const current = cpuTimes()
    const time = Date.now()
    const [available, disk, traffic] = await Promise.all([
      freeMemory(), statfs(root).catch(() => null), io(),
    ])
    if (controller.signal.aborted) return
    const { loads, cpu, service } = cpuLoad(lastCpu, current)
    lastCpu = current
    const memoryTotal = os.totalmem()
    const diskTotal = disk && disk.blocks * disk.bsize
    const diskFree = disk && disk.bavail * disk.bsize
    const values = {
      cpu, service, memory: percent(memoryTotal - available, memoryTotal),
      disk: disk && percent(disk.blocks - disk.bfree, disk.blocks), ...traffic,
    }
    latest = {
      time, values, model: current.model, loads, memoryTotal, available, diskTotal, diskFree,
      rss: process.memoryUsage.rss(), uptime: os.uptime(), serviceUptime: process.uptime(),
    }
    // A clock correction must not leave future samples on a backwards time axis.
    if (time <= samples.at(-1)?.time) samples.length = 0
    samples.push({ time, values })
    history.append({ time, values })
    while (samples.length > day / interval + 1 || samples[0].time < time - day) samples.shift()
    cache.clear()
  }
  function sample() {
    if (!pending) pending = collect().catch(() => {}).finally(() => { pending = undefined })
    return pending
  }
  sample()
  const timer = setInterval(sample, interval).unref()
  return {
    async snapshot({ minutes = '5' }) {
      const step = periods.get(minutes)
      check(step, '监测时间范围无效')
      if (!latest) await sample()
      check(latest && Date.now() - latest.time < interval * 3, '暂时无法获取服务主机指标', 503)
      if (!cache.has(minutes)) {
        if (step >= hour) {
          const time = latest.time
          const series = await history.series(time, Number(minutes), step)
            .catch(() => check(false, '暂时无法获取主机历史指标', 503))
          if (time !== latest.time) return this.snapshot({ minutes })
          cache.set(minutes, { host, latest, step, ...series })
        } else {
          const since = latest.time - Number(minutes) * 60000
          const recent = samples.filter(sample => sample.time >= since)
          cache.set(minutes, {
            host, latest, step, points: aggregate(recent, step), count: recent.length, summary: statistics(recent),
          })
        }
      }
      return cache.get(minutes)
    },
    close() {
      clearInterval(timer)
      controller.abort()
      return history.close()
    },
  }
}
