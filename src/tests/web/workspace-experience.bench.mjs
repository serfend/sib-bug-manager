import assert from 'node:assert/strict'
import { finderIndex, searchFinder } from '../../web/client/features/finder/search.mjs'
import { personalWork, taskPage } from '../../web/client/features/today/tasks.mjs'

const projects = [{ id: 1, name: '移动端' }, { id: 2, name: '平台' }]
const user = { id: 1, name: '测试员', role: '测试工程师', projects: [1, 2] }
const rows = Array.from({ length: 4204 }, (_, i) => ({
  id: i + 1, project: i % 2 + 1, title: '登录验证 ' + i, updated: 10000 - i,
  owner: 1, reporter: 1, state: 0, priority: i % 4, module: 2, version: 0, tags: [1],
  description: '网络稳定，页面返回空白。'.repeat(4),
  dueDate: '2027-01-' + String(1 + i % 28).padStart(2, '0'),
}))
const snapshot = { projects, user, rows, directory: [user] }

// Keep fixture setup and correctness checks outside the timed sections.
function measure(name, run) {
  const times = []
  let result
  for (let i = -10; i < 60; i++) {
    const start = performance.now()
    result = run()
    const duration = performance.now() - start
    if (i >= 0) times.push(duration)
  }
  times.sort((a, b) => a - b)
  const ms = (p) => times[Math.ceil(times.length * p) - 1].toFixed(2)
  console.log(name + ': p50 ' + ms(0.5) + ' ms, p95 ' + ms(0.95) + ' ms')
  return result
}

const index = measure('Build index', () => finderIndex(snapshot, assert.fail))
assert.equal(index.length, rows.length + projects.length)
const found = measure('Project and title', () => searchFinder(index, '移动端 登录', 2))
assert.equal(found.matches.length, 2102)
assert.ok(found.matches.every((item) => item.project === 1))
const exact = measure('Exact issue key', () => searchFinder(index, 'SIB-4204', 1))
assert.deepEqual(exact.matches.map((item) => item.id), [4204])
const first = measure('Work queue and first page', () => taskPage(
  personalWork(user, projects, rows, '2027-01-12').tasks,
  { category: 'all', risk: 'all', page: 1, project: 0, query: '' },
))
assert.equal(first.total, rows.length)
assert.equal(first.items.length, 40)
