import { execFile, spawn } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'

const execute = promisify(execFile)
const system = name => join(process.env.SystemRoot || 'C:\\Windows', 'System32', name + '.exe')

// Keep counters separate: adding/removing an interface must not look like a traffic spike.
export function rates(before, after, seconds) {
  if (!before || !after || !(seconds > 0)) return [null, null]
  let count = 0, incoming = 0, outgoing = 0
  for (const [name, [a, b]] of after) {
    const old = before.get(name)
    if (!old || !(a >= old[0] && b >= old[1])) continue
    incoming += a - old[0]
    outgoing += b - old[1]
    count++
  }
  return count ? [Math.round(incoming / seconds), Math.round(outgoing / seconds)] : [null, null]
}

export function linuxNetwork(text) {
  const devices = new Map()
  for (const line of text.trim().split('\n')) {
    const [name, fields] = line.trim().split(':')
    if (!fields || name === 'lo') continue
    const values = fields.trim().split(/\s+/)
    if (values.length >= 16) devices.set(name, [+values[0], +values[8]])
  }
  return devices
}

export function linuxDisks(text) {
  const disks = new Map()
  for (const line of text.trim().split('\n')) {
    const fields = line.trim().split(/\s+/)
    // Whole devices only. Partitions, loop and stacked volumes repeat the same I/O.
    if (/^(?:[hsv]d[a-z]+|xvd[a-z]+|nvme\d+n\d+|mmcblk\d+)$/.test(fields[2]) && fields.length >= 14)
      disks.set(fields[2], [+fields[5] * 512, +fields[9] * 512])
  }
  return disks
}

async function network(signal) {
  if (process.platform === 'linux') return linuxNetwork(await readFile('/proc/net/dev', 'utf8'))
  const options = { windowsHide: true, timeout: 2000, signal }
  if (process.platform === 'win32') {
    const { stdout } = await execute(system('netstat'), ['-e'], options)
    const bytes = stdout.match(/^[^\r\n]*?\s+(\d+)\s+(\d+)\s*$/m)
    if (bytes) return new Map([['all', [+bytes[1], +bytes[2]]]])
  }
  if (process.platform === 'darwin') {
    const { stdout } = await execute('/usr/sbin/netstat', ['-ibn'], options)
    const devices = new Map()
    for (const line of stdout.trim().split('\n')) {
      const row = line.trim().split(/\s+/)
      if (row[2]?.startsWith('<Link#') && !row[0].startsWith('lo'))
        devices.set(row[0], [+row.at(-5), +row.at(-2)])
    }
    return devices
  }
}

// typeperf emits one column per interface, grouped by counter in the requested order.
export function windowsRates(line) {
  const cells = line.split('","').slice(1).map(field => field.replace(/"$/, '').trim())
  if (cells.length < 4 || cells.length % 2 || cells.some(cell => !cell)) return
  const fields = cells.map(cell => Number(cell.replace(',', '.')))
  if (!fields.every(n => Number.isFinite(n) && n >= 0)) return
  const split = 1 + fields.length / 2
  const sum = (a, b) => a + b
  return [fields[0], fields[1], fields.slice(2, split).reduce(sum), fields.slice(split).reduce(sum)]
}

function windowsCounters(signal) {
  let child, retry = 0, count = 0, sums = [0, 0, 0, 0]
  function start() {
    if (signal.aborted || child || Date.now() < retry) return
    // One bounded, hidden native collector instead of launching a shell on each tick.
    child = spawn(system('typeperf'), [
      '\\PhysicalDisk(_Total)\\Disk Read Bytes/sec', '\\PhysicalDisk(_Total)\\Disk Write Bytes/sec',
      '\\Network Interface(*)\\Bytes Received/sec', '\\Network Interface(*)\\Bytes Sent/sec',
      '-si', '1', '-sc', '1800',
    ], { signal, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
    child.on('error', () => {}) // Missing counters or permissions: fall back to netstat.
    child.on('close', code => {
      child = undefined
      if (code === 0) start()
      else retry = Date.now() + 60000
    })
    createInterface({ input: child.stdout }).on('line', line => {
      const values = windowsRates(line)
      if (!values) return
      count++
      sums = sums.map((n, i) => n + values[i])
    })
  }
  const timer = setTimeout(start, 1000).unref()
  signal.addEventListener('abort', () => clearTimeout(timer), { once: true })
  return () => {
    if (!count) { start(); return }
    const [read, write, receive, send] = sums.map(n => Math.round(n / count))
    count = 0
    sums.fill(0)
    return { read, write, receive, send }
  }
}

export function createIoReader(signal) {
  const windows = process.platform === 'win32' && windowsCounters(signal)
  let previous, initial = true
  return async () => {
    if (windows && initial) {
      initial = false
      return { read: null, write: null, receive: null, send: null }
    }
    const current = windows && windows()
    if (current) {
      previous = undefined
      return current
    }
    const [net, disks] = await Promise.all([
      network(signal).catch(() => null),
      process.platform === 'linux' ? readFile('/proc/diskstats', 'utf8').then(linuxDisks).catch(() => null) : null,
    ])
    const time = performance.now()
    const seconds = previous ? (time - previous.time) / 1000 : 0
    const [read, write] = rates(previous?.disks, disks, seconds)
    const [receive, send] = rates(previous?.net, net, seconds)
    previous = { time, net, disks }
    return { read, write, receive, send }
  }
}
