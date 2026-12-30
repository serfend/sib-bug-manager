import assert from 'node:assert/strict'
import test from 'node:test'
import { filename } from '../../api/attachments/attachment-validation.mjs'
import { parseMeasurement, readMeasurement } from '../../web/client/features/issues/measurement-data.mjs'
import {
  measurementAxes, measurementFilename, measurementSeries,
} from '../../web/client/features/issues/measurement-series.mjs'

test('import quoted CSV with BOM, comments, Chinese headers and both signals', async () => {
  const file = new File(['\ufeff# capture\r\n时间(ms),"通道""1"",电流(mA)",电压/V\r\n0,+2.5e-1,3.3\r\n5,-.5,3.1\r\n'], '测试.CSV')
  const table = await readMeasurement(file)
  assert.equal(table.rows, 2)
  assert.equal(table.columns[1].name, '通道"1",电流(mA)')
  assert.deepEqual(table.columns.map((col) => col.unit), ['ms', 'mA', 'V'])
  assert.deepEqual(measurementAxes(table, 'current'), { x: 0, y: 1, choices: [1] })
  assert.deepEqual(measurementAxes(table, 'voltage'), { x: 0, y: 2, choices: [2] })
  const voltage = measurementSeries(table, 0, 2, 'mV')
  assert.equal(voltage.xLabel, '时间(ms)')
  assert.deepEqual(voltage.points.map(({ x, y }) => [x, y]), [[0, 3300], [5, 3100]])
  const current = measurementSeries(table, 0, 1, 'μA')
  assert.deepEqual([current.min, current.average, current.max], [-500, -125, 250])
})

test('recognize converted data tool CSV and never reinterpret a known opposing signal', () => {
  for (const [column, kind, unit, other] of [
    ['current_mA', 'current', 'mA', 'voltage'],
    ['voltage_V', 'voltage', 'V', 'current'],
  ]) {
    for (const axis of ['time_s', 'sample']) {
      const table = parseMeasurement('\ufeff' + axis + ',' + column + '\r\n1,3.4\r\n2,3.1')
      assert.deepEqual(measurementAxes(table, kind), { x: 0, y: 1, choices: [1] })
      assert.equal(table.columns[1].unit, unit)
      assert.equal(measurementAxes(table, other).y, -1)
    }
  }
})

test('load UTF-16 tab-separated files, separate units rows and instrument text with variable spacing', async () => {
  const tsv = '\ufeffTime\tCH1\tCH2\ns\tmA\tmV\n.01\t.2\t3\n.03\t.5\t4'
  for (const table of [
    await readMeasurement(new File([Buffer.from(tsv, 'utf16le')], 'sample.tsv')),
    parseMeasurement('Time (s)    CH1 [mA]    CH2 (mV)\n  .01    .2    3\n.03   .5  4'),
    parseMeasurement('Time CH1 CH2\n.01s 200uA 3mV\n.03s .5 mA 4 mV'),
    parseMeasurement('sep=;\nTime(s);CH1(mA);CH2(mV)\n0,01;0,2;3\n0,03;0,5;4'),
  ]) {
    const { x, y } = measurementAxes(table, 'current')
    const series = measurementSeries(table, x, y, 'μA')
    assert.deepEqual(series.points.map(({ x, y }) => [x, y]), [[0.01, 200], [0.03, 500]])
    assert.equal(measurementAxes(table, 'voltage').y, 2)
  }
})

test('prefix case matters: mega and milli differ by nine powers of ten', () => {
  const table = parseMeasurement('t,I(MA),V(MV)\n1,1,1\n2,2mA,2mV')
  assert.deepEqual(table.columns.map((col) => col.unit), ['', 'MA', 'MV'])
  for (const [i, unit] of [[1, 'mA'], [2, 'mV']])
    assert.deepEqual(measurementSeries(table, 0, i, unit).points.map((p) => p.y), [1e9, 2])
  const mixed = parseMeasurement('电流(μA)\n2 µA\n.003mA\n0.000004 A\n5uA\n3 V')
  const series = measurementSeries(mixed, -1, 0, 'μA')
  assert.deepEqual(series.points.map((p) => p.y), [2, 3, 4, 5])
  assert.equal(series.skipped, 1)
})

test('Chinese units and clocks preserve elapsed intervals rather than giving samples uniform spacing', () => {
  const table = parseMeasurement('时间,电流（毫安）,电压（伏）\n12:00:00,10,3.3\n12:00:00.125,500微安,3300毫伏\n12:00:01,1安,3伏')
  assert.deepEqual(table.columns.map((col) => col.unit), ['s', 'mA', 'V'])
  const series = measurementSeries(table, 0, 1, 'mA')
  assert.equal(series.xLabel, '相对时间 (s)')
  assert.deepEqual(series.points.map(({ x, y }) => [x, y]), [[0, 10], [0.125, 0.5], [1, 1000]])
  assert.deepEqual(Array.from(table.columns[2].values), [3.3, 3.3, 3])
  const dates = parseMeasurement('time,CH1\n2026-08-12T23:59:59Z,1\n2026-08-13T00:00:01Z,2')
  assert.equal(dates.columns[0].values[1], 2)
})

test('headerless input keeps its first reading; untagged data is labeled, not rescaled', () => {
  const table = parseMeasurement('0,1,2\n.5,5,6')
  assert.deepEqual(measurementAxes(table, 'current'), { x: 0, y: 1, choices: [0, 1, 2] })
  assert.equal(measurementAxes(table, 'voltage').y, 2)
  const single = parseMeasurement('4\r4\r4')
  assert.deepEqual(measurementAxes(single, 'current'), { x: -1, y: 0, choices: [0] })
  const series = measurementSeries(single, -1, 0, 'mA')
  assert.equal(series.xLabel, '采样序号')
  assert.equal(series.min, 4)
  assert.equal(series.max, 4)
  assert.equal(series.count, 3)
})

test('invalid cells, overflow and broken records count as gaps, not zeros or partial numeric values', () => {
  const table = parseMeasurement('t,i\n0,0\n1, \n2,3bad\n3,NaN\n4,1e400\n5,6,7\n6,=1+2\n7,-4')
  const series = measurementSeries(table, -1, 1, 'A')
  assert.deepEqual(series.points.map(({ x, y }) => [x, y]), [[1, 0], [8, -4]])
  assert.notEqual(series.points[0].segment, series.points[1].segment)
  assert.equal(series.average, -2)
  assert.equal(series.skipped, 6)
  assert.match(measurementSeries(parseMeasurement('1,2\n1,3'), 0, 1, 'A').error, /横轴/)
  assert.match(measurementSeries(parseMeasurement('1,2\n,3\n2,'), 0, 1, 'A').error, /不足/)
  assert.match(measurementSeries(parseMeasurement('1,-1e308\n2,1e308'), 0, 1, 'A').error, /范围/)
})

test('refuse unsupported files, binary, empty, malformed and oversized sources', async () => {
  await assert.rejects(readMeasurement(new File(['1\n2'], 'sample.xlsx')), /CSV/)
  await assert.rejects(readMeasurement(new File([], 'empty.csv')), /为空/)
  await assert.rejects(readMeasurement({ name: 'large.csv', size: 10 * 1024 * 1024 + 1 }), /10 MB/)
  assert.throws(() => parseMeasurement('1,2\n3,4\0'), /二进制/)
  assert.throws(() => parseMeasurement('time,current\n1,"0.5\n2,0.8'), /引号/)
  for (const source of ['', '\n', 'time,voltage\n0,2', 'none\nNaN\n∞']) {
    assert.throws(() => parseMeasurement(source), /至少两行/)
  }
  assert.throws(() => parseMeasurement(','.repeat(16385)), /单行/)
  assert.throws(() => parseMeasurement('1,'.repeat(64) + '1'), /64 列/)
  assert.throws(() => parseMeasurement('1\n'.repeat(200003)), /20 万行/)
  assert.throws(() => parseMeasurement(('1,'.repeat(63) + '1\n').repeat(31251)), /200 万个单元格/)
})

test('200k samples retain brief positive and negative peaks, endpoints, order and full resolution statistics', () => {
  const table = parseMeasurement('I(mA)\n' + '1\n'.repeat(88321) + '99\n-97\n' + '1\n'.repeat(111677))
  const series = measurementSeries(table, -1, 0, 'mA')
  assert.equal(series.count, 200000)
  assert.ok(series.points.length <= 4000)
  assert.deepEqual(series.points.filter((p) => p.y !== 1).map((p) => p.x), [88322, 88323])
  assert.equal(series.points[0].x, 1)
  assert.equal(series.points.at(-1).x, 200000)
  assert.ok(Math.abs(series.average - 1) < 1e-10)
  assert.deepEqual([series.min, series.max], [-97, 99])
})

test('generated PNG names identify the chart and meet the upload filename rules', () => {
  assert.equal(measurementFilename('log.1.tsv', 'current'), '电流输出图-log.1.png')
  assert.equal(measurementFilename('测试.TXT', 'voltage'), '电压图-测试.png')
  for (const source of ['../a:b\u202e?.csv', '𠮷'.repeat(150) + '.csv', '测量'.repeat(100) + '.dat', '.txt']) {
    const name = measurementFilename(source, 'voltage')
    assert.equal(filename(encodeURIComponent(name)), name)
  }
})
