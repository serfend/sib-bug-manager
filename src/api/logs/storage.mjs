import { check } from '../workspace/workspace-rules.mjs'

const retention = 90 * 86400000
const pageSize = 25
const columns = ['stream', 'time', 'level', 'source', 'message', 'target', 'actor', 'name', 'request', 'route', 'status', 'duration', 'ip']
const schema = (identity) => `
  CREATE TABLE IF NOT EXISTS system_logs (
    id ${identity} PRIMARY KEY, stream TEXT NOT NULL, time BIGINT NOT NULL,
    level TEXT NOT NULL, source TEXT NOT NULL, message TEXT NOT NULL, target TEXT,
    actor INTEGER, name TEXT, request TEXT, route TEXT, status INTEGER, duration INTEGER
  );
  CREATE INDEX IF NOT EXISTS logs_by_stream ON system_logs(stream, id DESC);
  CREATE INDEX IF NOT EXISTS logs_by_actor ON system_logs(stream, actor, id DESC);
`
export const postgresLogsSchema = schema('BIGINT GENERATED ALWAYS AS IDENTITY')

// Snapshot only the authenticated account. Never take a login from a submitted form or header.
const insert = login => `INSERT INTO system_logs (${columns.join(',')},login)
  VALUES (${columns.map(() => '?').join(',')},${login})`
const plainInsert = insert('NULL')
const accountInsert = insert('(SELECT login FROM accounts WHERE member=?)')
function entry(row) {
  const values = columns.map(key => row[key] ?? null)
  if (row.stream === 'operations' && row.actor) return [accountInsert, [...values, row.actor]]
  return [plainInsert, values]
}
// Prune independently: a noisy service must never evict the audit trail.
const prune = `DELETE FROM system_logs WHERE stream=? AND
  (time<? OR id <= (SELECT id FROM system_logs WHERE stream=? ORDER BY id DESC LIMIT 1 OFFSET 50000))`

function filters({ stream, q = '', level, source, actor, since, until, anchor, page = '1', batch }) {
  const levels = stream === 'business' ? ['success', 'failed'] : ['info', 'warn', 'error', 'debug']
  check(stream === 'business' || stream === 'operations', '日志类型无效')
  check(typeof q === 'string' && q.length <= 100 && !q.includes('\0'), '搜索条件无效')
  check(!level || levels.includes(level), '日志级别无效')
  check(!source || (typeof source === 'string' && source.length <= 32 && !source.includes('\0')), '日志来源无效')
  for (const value of [actor, since, until, anchor, page]) {
    if (value !== undefined) check(typeof value === 'string' && /^[1-9]\d*$/.test(value) &&
      Number.isSafeInteger(Number(value)), '日志查询参数无效')
  }
  check(Number(page) <= 10000 && (!actor || Number(actor) <= 2147483647), '日志查询超出范围')
  check(!since || !until || Number(since) <= Number(until), '开始时间不能晚于结束时间')
  check(batch === undefined || (batch === '1' && anchor && page === '1'), '日志批次参数无效')
  const where = ['stream=?', 'time>=?']
  const params = [stream, Math.max(Date.now() - retention, Number(since ?? 0))]
  for (const [test, value] of [['time<=?', until], ['level=?', level], ['source=?', source], ['actor=?', actor], ['id<=?', anchor]]) {
    if (value) { where.push(test); params.push(value) }
  }
  if (q.trim()) {
    const pattern = '%' + q.trim().toLowerCase().replace(/[!%_]/g, '!$&') + '%'
    const fields = ['message', 'target', 'name', 'source', 'request', 'route']
    if (stream === 'operations') fields.push('ip', 'login')
    where.push('(' + fields.map(key => `lower(${key}) LIKE ? ESCAPE '!'`).join(' OR ') + ')')
    params.push(...fields.map(() => pattern))
  }
  return { clause: ' FROM system_logs WHERE ' + where.join(' AND '), params, page: Number(page), batch }
}

async function list({ clause, params, page, batch }, all) {
  // Exports walk the existing snapshot by descending ID, without recounting or skipping earlier batches.
  if (batch) return { rows: await all('SELECT *' + clause + ' ORDER BY id DESC LIMIT 500', params) }
  // Keep new arrivals out of the current and subsequent pages, including between the two SQLite reads.
  const [{ total, anchor }] = await all('SELECT count(*) AS total, max(id) AS anchor' + clause, params)
  const current = Math.min(page, Math.ceil(total / pageSize) || 1)
  const rows = total ? await all('SELECT *' + clause + ' AND id<=? ORDER BY id DESC LIMIT ? OFFSET ?',
    [...params, anchor, pageSize, (current - 1) * pageSize]) : []
  return { rows, total, pageSize, page: current, anchor }
}

function cleanup() {
  const remaining = new Map()
  return (stream) => {
    const count = remaining.get(stream) ?? 0
    remaining.set(stream, count ? count - 1 : 255)
    if (!count) return [stream, Date.now() - retention, stream]
  }
}

export function sqliteLogs(db) {
  db.exec(schema('INTEGER'))
  const existing = db.prepare('PRAGMA table_info(system_logs)').all()
  for (const key of ['ip', 'login']) {
    if (!existing.some(column => column.name === key)) db.exec(`ALTER TABLE system_logs ADD COLUMN ${key} TEXT`)
  }
  // The accounts table is initialized after the first startup messages.
  const statements = new Map()
  const trim = db.prepare(prune)
  const due = cleanup()
  return {
    append(row) {
      const [sql, values] = entry(row)
      if (!statements.has(sql)) statements.set(sql, db.prepare(sql))
      statements.get(sql).run(...values)
      const params = due(row.stream)
      if (params) trim.run(...params)
    },
    list(query) {
      return list(filters(query), (sql, args) => db.prepare(sql).all(...args))
    },
  }
}

function pg(sql) {
  let index = 0
  return sql.replaceAll('?', () => '$' + ++index)
}

export function postgresLogs(db) {
  const due = cleanup()
  return {
    append: row => db.write(async tx => {
      const [sql, values] = entry(row)
      await tx.query(pg(sql), values)
      const params = due(row.stream)
      if (params) await tx.query(pg(prune), params)
    }),
    list(query) {
      const args = filters(query)
      return db.read(tx => list(args, (sql, params) => tx.all(pg(sql), params)))
    },
  }
}
