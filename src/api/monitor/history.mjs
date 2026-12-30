import { hostname } from 'node:os'

export const hour = 3600000
const retention = 90 * 24 * hour
export const metrics = ['cpu', 'service', 'memory', 'disk', 'read', 'write', 'receive', 'send']
const slot = time => Math.floor(time / hour)

// Start a separate row after a restart, even within the same hour. A checkpoint
// only replaces samples from this run, never the preceding run's partial hour.
export const resourceHistorySchema = `
  CREATE TABLE IF NOT EXISTS resource_history (
    source TEXT NOT NULL, started BIGINT NOT NULL, sampled BIGINT NOT NULL,
    payload TEXT NOT NULL, PRIMARY KEY (source, started)
  );
  CREATE INDEX IF NOT EXISTS resource_history_expiry ON resource_history(sampled);
`
const select = 'SELECT payload FROM resource_history WHERE source=? AND started>=? AND sampled<? ORDER BY started'
const upsert = `INSERT INTO resource_history (source, started, sampled, payload) VALUES (?, ?, ?, ?)
  ON CONFLICT (source, started) DO UPDATE SET sampled=excluded.sampled, payload=excluded.payload
  WHERE resource_history.sampled < excluded.sampled`
const prune = 'DELETE FROM resource_history WHERE sampled<?'

export function sqliteHistory(db) {
  db.exec(resourceHistorySchema)
  const read = db.prepare(select), save = db.prepare(upsert), trim = db.prepare(prune)
  return {
    load: (...params) => read.all(...params),
    save(params, cutoff) {
      save.run(...params)
      if (cutoff !== undefined) trim.run(cutoff)
    },
  }
}

export function postgresHistory(db) {
  function pg(sql) {
    let i = 0
    return sql.replaceAll('?', () => '$' + ++i)
  }
  return {
    load: (...params) => db.read(tx => tx.all(pg(select), params)),
    save: (params, cutoff) => db.write(async tx => {
      await tx.query(pg(upsert), params)
      if (cutoff !== undefined) await tx.query(pg(prune), [cutoff])
    }),
  }
}

function bucket(time) {
  return { from: time, time, count: 0, sum: {}, valid: {}, peak: {}, peakAt: {} }
}

// Merge unrounded sums and per-metric counts, since availability and the
// number of samples in each hour can differ.
function add(target, item) {
  target.time = item.time
  target.count += item.count ?? 1
  for (const key of metrics) {
    const peak = (item.values ?? item.peak)[key]
    if (peak == null) continue
    target.sum[key] = (target.sum[key] ?? 0) + (item.sum?.[key] ?? peak)
    target.valid[key] = (target.valid[key] ?? 0) + (item.valid?.[key] ?? 1)
    if (target.peak[key] == null || peak > target.peak[key]) {
      target.peak[key] = peak
      target.peakAt[key] = item.peakAt?.[key] ?? item.time
    }
  }
}

function stats(row) {
  const avg = {}, peak = {}, peakAt = {}
  for (const key of metrics) {
    avg[key] = row.valid[key] ? Math.round(row.sum[key] / row.valid[key] * 100) / 100 : null
    peak[key] = row.peak[key] ?? null
    peakAt[key] = row.peakAt[key] ?? null
  }
  return { avg, peak, peakAt }
}

export function historySeries(rows, since, step) {
  const total = bucket(since), groups = []
  for (const row of rows) {
    if (row.from < since) continue
    if (!groups.length || Math.floor(groups.at(-1).time / step) !== Math.floor(row.time / step)) {
      groups.push(bucket(row.from))
    }
    add(groups.at(-1), row)
    add(total, row)
  }
  const points = groups.map(row => {
    const { avg, peak } = stats(row)
    return { from: row.from, time: row.time, avg, peak }
  })
  return { count: total.count, points, summary: stats(total) }
}

export function createHistory(storage, source = process.env.SIB_MONITOR_ID || hostname()) {
  const rows = [], pending = new Set()
  let previous, started, checkpoint = 0
  function save(row, trim = false) {
    if (!storage || !row) return
    try {
      const work = storage.save([source, row.from, row.time, JSON.stringify(row)], trim ? row.time - retention : undefined)
      if (work) {
        pending.add(work)
        work.catch(() => console.warn('主机指标历史保存失败')).finally(() => pending.delete(work))
      }
    } catch {
      console.warn('主机指标历史保存失败')
    }
  }
  return {
    append(sample) {
      const { time } = sample
      if (time <= rows.at(-1)?.time) {
        rows.length = 0
        previous = undefined
      }
      const last = rows.at(-1)
      const next = !last || slot(time) !== slot(last.time)
      if (next) {
        if (!last) started = time
        else save(last)
        rows.push(bucket(time))
        while (rows[0].time < time - retention) rows.shift()
      }
      add(rows.at(-1), sample)
      if (next || time - checkpoint >= 60000) {
        save(rows.at(-1), next)
        checkpoint = time
      }
    },
    async series(time, minutes, step) {
      // Load older runs only on demand. Keep the current, incomplete hour live.
      if (storage && !previous) {
        previous = Promise.resolve(storage.load(source, started - retention, started))
          .then(records => records.map(row => JSON.parse(row.payload)))
          .catch(error => { previous = undefined; throw error })
      }
      const older = await previous ?? []
      const since = (slot(time) + 1) * hour - minutes * 60000
      return historySeries([...older, ...rows], since, step)
    },
    close() {
      save(rows.at(-1))
      if (pending.size) return Promise.allSettled(pending)
    },
  }
}
