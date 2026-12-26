import { ensureSchema } from './schema.mjs'

// Require an explicit target. Never inherit PGHOST/PGDATABASE or URL overrides.
export function postgresOptions(value) {
  try {
    const url = new URL(value)
    const host = url.hostname.replace(/^\[|\]$/g, '')
    const database = decodeURIComponent(url.pathname.slice(1))
    const user = decodeURIComponent(url.username)
    const password = decodeURIComponent(url.password)
    const ssl = url.searchParams.get('sslmode')
    if (
      !['postgres:', 'postgresql:'].includes(url.protocol) || !host || host.includes('%') ||
      !database || database.includes('/') || !user || !password || url.hash || url.port === '0' ||
      [user, password, database].some((s) => s.includes('\0')) ||
      url.searchParams.size !== (ssl === null ? 0 : 1) ||
      ![null, 'disable', 'require', 'verify-full'].includes(ssl)
    ) throw Error()
    return {
      host, user, password, database, port: Number(url.port || 5432),
      ssl: ssl === 'disable' || (ssl === null && ['127.0.0.1', 'localhost', '::1'].includes(host))
        ? false : { rejectUnauthorized: true },
      options: '-c search_path=sibtrack,pg_temp',
      application_name: 'SibTrack',
      connectionTimeoutMillis: 5000,
      statement_timeout: 30000,
      idle_in_transaction_session_timeout: 60000,
    }
  } catch {
    throw Error('PostgreSQL: SIB_TEAM_POSTGRES_URL 无效，请指定账号、密码、主机和库名')
  }
}

function databaseError(err) {
  // Raw driver errors can contain connection details, bound parameters or entire rows.
  if (err.status || err.message?.startsWith('PostgreSQL: ')) return err
  const code = /^[A-Z0-9_]{2,30}$/.test(err.code) ? ' (' + err.code + ')' : ''
  return Error('PostgreSQL: 连接或数据库操作失败' + code)
}

export async function openPostgres(url, { migrate = true } = {}) {
  const config = postgresOptions(url)
  const { default: pg } = await import('pg')
  // SQLite and the JSON protocol both use JS numbers for millisecond timestamps.
  config.types = {
    getTypeParser(oid, format) {
      if (oid !== 20 || format === 'binary') return pg.types.getTypeParser(oid, format)
      return (s) => {
        const n = Number(s)
        if (!Number.isSafeInteger(n)) throw Error('PostgreSQL: 数值超出安全范围')
        return n
      }
    },
  }
  const pool = new pg.Pool(config)
  pool.on('error', (err) => console.error(databaseError(err).message))
  const listeners = new Set()
  let closing

  async function transaction(begin, work) {
    const client = await pool.connect().catch((err) => { throw databaseError(err) })
    const callbacks = []
    const rollback = []
    const query = (sql, params) => client.query(sql, params)
    let result, broken, committing = false
    // pg-pool only installs its idle error listener after release.
    const onError = () => { broken = true }
    client.on('error', onError)
    try {
      await query(begin)
      result = await work({
        query,
        one: async (...args) => (await query(...args)).rows[0],
        all: async (...args) => (await query(...args)).rows,
        afterCommit: (callback) => callbacks.push(callback),
        afterRollback: (callback) => rollback.push(callback),
      })
      committing = true
      const commit = await query('COMMIT')
      if (commit.command !== 'COMMIT') {
        committing = false
        throw Error('PostgreSQL: 事务已回滚')
      }
    } catch (err) {
      try {
        await query('ROLLBACK')
      } catch {
        broken = true
      }
      // A network failure during COMMIT leaves the outcome unknown. Keep staged files.
      if (!committing || err.severity === 'ERROR') {
        for (const discard of rollback) await discard()
      }
      throw databaseError(err)
    } finally {
      client.off('error', onError)
      client.release(broken)
    }
    // A failed publisher cannot roll back a committed write or tell callers to retry it.
    for (const publish of callbacks) {
      try { await publish() } catch { console.error('PostgreSQL: 提交后通知失败') }
    }
    return result
  }
  const read = (work) => transaction('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY', work)
  const write = (work) => transaction('BEGIN', work)

  // LISTEN is session state. Never return a subscribed connection to the request pool.
  async function listen(onMessage, onDisconnect) {
    if (closing) throw Error('PostgreSQL: 连接池已关闭')
    const client = new pg.Client(config)
    let ended
    function stop() {
      listeners.delete(stop)
      return ended ??= client.end()
    }
    function disconnected() {
      if (!listeners.has(stop)) return
      void stop().catch(() => {})
      onDisconnect?.()
    }
    listeners.add(stop)
    client.on('error', disconnected)
    client.on('end', disconnected)
    client.on('notification', ({ payload }) => onMessage(payload))
    try {
      await client.connect()
      await client.query('LISTEN sibtrack_changes')
      return stop
    } catch (err) {
      await stop().catch(() => {})
      throw databaseError(err)
    }
  }
  function close() {
    return closing ??= Promise.all([pool.end(), ...Array.from(listeners, (stop) => stop())])
  }
  try {
    const cookieId = await (migrate ? write : read)((tx) => ensureSchema(tx, migrate))
    return { cookieId, read, write, listen, close }
  } catch (err) {
    await close()
    throw err
  }
}
