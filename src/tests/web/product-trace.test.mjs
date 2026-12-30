import assert from 'node:assert/strict'
import test from 'node:test'
import {
  productionChoice, productionSummary, sameProduction, toggleSamplePart, traceCsvValues, traceValues,
} from '../../shared/product-trace.mjs'
import { finderIndex, searchFinder } from '../../web/client/features/finder/search.mjs'

test('sample parts toggle in process order and full process replaces (or yields to) individual steps', () => {
  let value = productionChoice('研发制样')
  value = toggleSamplePart(value, '包装')
  value = toggleSamplePart(value, '电极')
  assert.equal(productionSummary(value), '研发制样 · 电极、包装')
  assert.equal(sameProduction(value, { type: '研发制样', parts: ['包装', '电极'] }), true)
  assert.equal(sameProduction(value, { type: '研发制样', parts: ['包装'] }), false)
  value = productionChoice('NPI制样', value.parts)
  assert.deepEqual(value.parts, ['电极', '包装'])
  value = toggleSamplePart(value, '全流程')
  assert.deepEqual(value.parts, ['全流程'])
  assert.deepEqual(toggleSamplePart(value, '全流程'), { type: 'NPI制样' })
  value = toggleSamplePart(value, '点胶')
  assert.deepEqual(value.parts, ['点胶'])
  assert.deepEqual(toggleSamplePart(value, '点胶'), { type: 'NPI制样' })
  assert.deepEqual(productionChoice('生产量产', value.parts), { type: '生产量产' })
  assert.deepEqual(productionChoice('生产样机', value.parts), { type: '生产样机' })
  assert.deepEqual(productionChoice(undefined, value.parts), {})
})

const trace = {
  batchNumber: '0004503', bluetoothNumber: 'Leaf.007-A', serialNumber: '12345678901234567890',
  production: { type: 'NPI制样', parts: ['电极', '点胶'] },
}

test('finder indexes original identifiers and Chinese production terms only in accessible projects', () => {
  const row = { ...trace, title: '复现', tags: [], state: 0, module: 0, version: 0, priority: 1, updated: 1 }
  const index = finderIndex({
    user: { id: 1, role: '观察员', projects: [1] }, directory: [],
    projects: [{ id: 1, name: '本项目' }, { id: 2, name: '其他项目' }],
    rows: [{ ...row, project: 1, id: 10 }, { ...row, project: 2, id: 11 }],
  })
  for (const query of ['0004503', 'leaf.007-a', trace.serialNumber, 'npi制样 点胶', '电极']) {
    assert.deepEqual(searchFinder(index, query, 1, 'issue').matches.map((hit) => hit.id), [10], query)
  }
})

test('export protects leading zeroes, long digits, dates and exponents without changing search or storage', () => {
  assert.deepEqual(traceCsvValues(trace), ["'0004503", 'Leaf.007-A', "'12345678901234567890", 'NPI制样', '电极、点胶'])
  assert.deepEqual(traceValues(trace), ['0004503', 'Leaf.007-A', '12345678901234567890', 'NPI制样', '电极、点胶'])
  assert.deepEqual(traceCsvValues({ batchNumber: '01-02', bluetoothNumber: '00:03:04', serialNumber: '01E08' }),
    ["'01-02", "'00:03:04", "'01E08", '', ''])
  assert.deepEqual(traceCsvValues({}), ['', '', '', '', ''])
})
