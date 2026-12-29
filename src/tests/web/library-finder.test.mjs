import test from 'node:test'
import assert from 'node:assert/strict'
import { libraryIndex, searchFinder } from '../../web/client/features/finder/search.mjs'

const scopes = new Map([
  [7, { id: 7, name: '库 #7 · 本项目' }],
  [8, { id: 8, name: '共享库 #8' }],
])
const head = { id: 1, code: 'TC-456', title: '支付入口', version: 2, updated: 123 }
const hits = [
  { ...head, project: 8 }, { ...head, project: 7 }, { ...head, project: 7, id: 2, code: 'TC-4569' },
  { ...head, project: 9, title: '已撤权标题' },
]

test('authorized library results use (library, item) identity and rank exact code then current library', () => {
  const index = libraryIndex(hits, scopes)
  const { matches, counts } = searchFinder(index, 'tc-456', 7, 'library')
  assert.equal(counts.library, 3)
  assert.equal(new Set(matches.map((item) => item.key)).size, 3)
  assert.deepEqual(matches.map((item) => item.target), [
    { kind: 'library', project: 7, id: 1 },
    { kind: 'library', project: 8, id: 1 },
    { kind: 'library', project: 7, id: 2 },
  ])
  assert.equal(matches[1].projectName, '共享库 #8')
  assert.equal(matches[1].status, 'v2')
  assert.equal(searchFinder(index, 'C-45 支付', 7).matches.length, 3)
  assert.doesNotMatch(JSON.stringify(index), /已撤权标题/)
})

test('rechecking a stale response against revoked scopes drops titles and counts before ranking', () => {
  const { matches, counts } = searchFinder(libraryIndex(hits, new Map()), '支付', 7)
  assert.deepEqual(matches, [])
  assert.equal(counts.all, 0)
})
