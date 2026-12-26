import { once } from 'node:events'
import { parentPort, workerData } from 'node:worker_threads'
import { openStore } from '../../api/store.mjs'

const { file, actor, id } = workerData
const store = openStore(file)
let result
try {
  const { rev } = store.getIssue(id)
  parentPort.postMessage(rev)
  await once(parentPort, 'message')
  try {
    store.mutate({ actor, kind: 'edit', targets: [{ id, rev }], fields: { title: '写入者' + actor } })
    result = 'saved'
  } catch (error) {
    if (error.status !== 409) throw error
    result = 'conflict'
  }
} finally {
  store.close()
}
parentPort.postMessage(result)
