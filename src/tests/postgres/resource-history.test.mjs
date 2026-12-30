import assert from 'node:assert/strict'
import test from 'node:test'
import { createHistory, hour, postgresHistory } from '../../api/monitor/history.mjs'
import { openPostgres } from '../../api/postgres/connection.mjs'
import { isolated, temporaryCluster } from '../fixtures/postgres-cluster.mjs'

test('PostgreSQL retains resource rollups across monitor restarts', isolated, async t => {
  const { url } = await temporaryCluster(t)
  const db = await openPostgres(url)
  try {
    const storage = postgresHistory(db)
    const time = Date.now()
    const previous = createHistory(storage, 'node-1')
    previous.append({ time: time - 2 * hour, values: { cpu: 81 } })
    previous.append({ time: time - 2 * hour + 5000, values: { cpu: 90 } })
    await previous.close()
    const live = createHistory(storage, 'node-1')
    live.append({ time, values: { cpu: 9 } })
    const { count, summary } = await live.series(time, 10080, hour)
    assert.equal(count, 3)
    assert.equal(summary.avg.cpu, 60)
    assert.equal(summary.peakAt.cpu, time - 2 * hour + 5000)
    await live.close()
  } finally {
    await db.close()
  }
})
