import assert from 'node:assert/strict'
import test from 'node:test'
import { openTeamPostgres } from '../../api/postgres/store.mjs'
import { testExample } from '../../shared/test-data.mjs'
import { isolated, temporaryCluster } from '../fixtures/postgres-cluster.mjs'

test('PostgreSQL serializes concurrent test imports and commits a single directory update', isolated, async t => {
  const { url } = await temporaryCluster(t)
  const store = await openTeamPostgres(url)
  try {
    const actor = { id: await store.accounts.register({
      login: 'admin', name: 'admin', salt: 'test', hash: Buffer.from('test'), first: true, project: 'A',
    }, { digest: 'admin', previous: '', expires: Date.now() + 120000 }) }
    const input = { data: testExample('baselines'), project: 1 }
    const version = await store.eventTransport.version()
    const preview = await store.testData(actor, input, 'admin', false)
    assert.equal(preview.library, 4)
    assert.equal(await store.eventTransport.version(), version)
    const apply = () => store.testData(actor, { ...input, revision: preview.revision }, 'admin', true)
    const results = await Promise.allSettled([apply(), apply()])
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1)
    assert.equal(results.find(r => r.status === 'rejected').reason.status, 409)
    assert.equal(await store.eventTransport.version(), version + 1)
    const [project] = (await store.snapshot(null, 'admin')).projects
    assert.equal(project.libraryRev, 4)
    const page = await store.libraryPage(actor, { project: 1, revision: 4, size: 20, page: 1 }, 'admin')
    assert.deepEqual(page.items.reverse(), project.baselines[0].items)
    assert.deepEqual(project.testPlans[0].cases.map(c => c.source), project.baselines[0].items)
    assert.equal((await store.testData(actor, { ...input, data: testExample('library') }, 'admin', false)).reused, 4)
  } finally {
    await store.close()
  }
})
