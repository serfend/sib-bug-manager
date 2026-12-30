import test from 'node:test'
import assert from 'node:assert/strict'
import {
  attachmentsChanged, draftScope, listDrafts, readableDraft, restoreSource, saveDraft,
} from '../../web/client/features/issues/draft-store.mjs'
import { runEvidence } from '../../web/client/features/issues/run-evidence.mjs'

const link = { planId: 7, caseId: 1, run: 1 }
const run = { executor: 4, executed: 100, result: 4, version: 1, note: '复测前的失败记录' }
const project = {
  id: 2, testPlans: [{ id: 7, name: '验证', cases: [
    { id: 1, code: 'CASE-01', title: '重连', history: [run, { ...run, executed: 200, result: 1 }] },
  ] }],
}
const log = new File(['local log'], '本地.log', { type: 'text/plain', lastModified: 1 })
const chart = new File([new Uint8Array([0, 1, 2])], '电流.png', { type: 'image/png' })
const pending = [{ file: log, kind: 'general' }, { file: chart, kind: 'current-output' }]
const selected = [{ id: 'a'.repeat(32), step: 1, name: '执行.txt', size: 7, type: 'text/plain' }]
const content = {
  draft: {
    title: '', description: '未完成', owner: 0, module: 0, version: 0, environment: 1, priority: 2,
    tags: [0, 3], sampleChange: { changed: true, content: '' }, testLinks: [link],
    batchNumber: '000001', production: { type: '研发制样', parts: ['电极'] },
  },
  pending, selected, link, evidence: runEvidence(project, link),
}

test('draft scope separates accounts and projects even with overlapping numeric prefixes', () => {
  const keys = [[1, 2], [2, 1], [1, 12], [11, 2]].map(([actor, project]) => draftScope(actor, project))
  assert.equal(new Set(keys).size, keys.length)
})

test('drafts accept unfinished required fields but reject damaged snapshots and unsafe execution references', () => {
  assert.equal(readableDraft(content), true)
  assert.equal(readableDraft({ draft: content.draft, pending: [], selected: [] }), true)
  for (const patch of [
    { draft: undefined }, { draft: { ...content.draft, testLinks: [null] } },
    { draft: { ...content.draft, production: { parts: 'bad' } } },
    { draft: { ...content.draft, tags: '3' } }, { pending: [{ file: {}, kind: 'general' }] },
    { pending: [{ file: chart, kind: 'missing' }] }, { selected: [{ ...selected[0], id: '../other' }] },
    { evidence: undefined }, { link: { ...link, run: 2 } },
  ]) assert.ok(!readableDraft({ ...content, ...patch }))
})

test('attachment guards detect removal, chart reclassification and replacement by a similar file', () => {
  assert.equal(attachmentsChanged(content), true)
  assert.equal(attachmentsChanged(content, content), false)
  assert.equal(attachmentsChanged({ pending: [], selected: [] }), false)
  const replacement = new File(['other log'], log.name, { type: log.type, lastModified: log.lastModified })
  for (const patch of [
    { pending: [] }, { selected: [] }, { pending: [pending[0], { file: chart, kind: 'general' }] },
    { pending: [{ file: replacement, kind: 'general' }, pending[1]] },
    { selected: [{ ...selected[0], step: 2 }] },
  ]) assert.equal(attachmentsChanged({ ...content, ...patch }, content), true)
  assert.equal(attachmentsChanged({ pending, selected: structuredClone(selected) }, content), false)
})

test('restore follows the saved execution, not the latest run or a different entry point', () => {
  assert.deepEqual(restoreSource(project, content), { link, evidence: content.evidence })
  assert.deepEqual(restoreSource(project, { link: { planId: 7 } }), { link: { planId: 7 } })
  assert.deepEqual(restoreSource(project, {}), { link: undefined })
  assert.equal(restoreSource({ id: 2 }, content), undefined)
  const replaced = structuredClone(project)
  replaced.testPlans[0].cases[0].history[0].executed++
  assert.equal(restoreSource(replaced, content), undefined)
})

test('unavailable storage or unreadable local files reject without discarding the input', async () => {
  const scope = draftScope(1, 2)
  const blocked = new DOMException('blocked', 'SecurityError')
  const original = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB')
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, get() { throw blocked } })
  try {
    await assert.rejects(listDrafts(scope), blocked)
    await assert.rejects(saveDraft(scope, content), blocked)
    const missing = new File(['x'], 'gone.log')
    missing.arrayBuffer = async () => { throw Error('file removed') }
    await assert.rejects(saveDraft(scope, {
      ...content, pending: [...pending, { file: missing, kind: 'general' }],
    }), /file removed/)
    assert.equal(await content.pending[0].file.text(), 'local log')
    assert.deepEqual(content.selected, selected)
  } finally {
    if (original) Object.defineProperty(globalThis, 'indexedDB', original)
    else delete globalThis.indexedDB
  }
})
