import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { dataCsv, dataLimit, exampleLog, readDataFile } from '../../web/client/features/issues/data-cleaner.mjs'
import { convertData } from '../../web/client/features/issues/data-conversion.mjs'
import { csvFile, csvTemplate, jsonlTemplate, offlinePage } from '../../web/client/features/issues/data-downloads.mjs'

test('key-value logs accept named readings, signed exponents, Chinese units and mixed unit scales', () => {
  const data = convertData([
    '\ufeff# device=demo',
    'INFO t=0ms I=0 V = 3.2',
    'debug: 1234567',
    't=1.5ms current=-1.2e-3 A; voltage=3300mV',
    '时间：3000 微秒，电流：2500 微安；电压：3.4伏',
    't=4ms I(μA)=500 V[mV]=3050',
  ].join('\r\n'))
  assert.equal(data.format, 'LOG')
  assert.equal(data.skipped, 1)
  assert.equal(data.invalid, 0)
  assert.equal(dataCsv(data), 'time_s,current_mA,voltage_V\r\n0,0,3.2\r\n0.0015,-1.2,3.3\r\n0.003,2.5,3.4\r\n0.004,0.5,3.05\r\n')
})

test('timestamps in log prefixes and JSON are relative to the first valid wall clock', () => {
  const log = convertData('[09:08:07.123] WARN I=15mA\n[09:08:07.129] I=17mA')
  assert.deepEqual(log.rows.map((row) => row.time), [0, 0.006])
  const source = { meta: { status: 'ok' }, records: [
    { timestamp: '2026-11-20T23:59:59.900Z', data: { current_a: 0.023 } },
    { timestamp: '2026-11-21T00:00:00.100Z', data: { current_a: 0.032 } },
  ] }
  const data = convertData(JSON.stringify(source, null, 2))
  assert.equal(data.format, 'JSON')
  assert.equal(dataCsv(data), 'time_s,current_mA\r\n0,23\r\n0.2,32\r\n')
})

test('unit selection affects only numeric fields with no explicit unit', () => {
  const source = JSON.stringify({ data: { rows: [
    { t: 1, current: '0.05', voltage: '3100' },
    { time_ms: 20, current_uA: 2000, voltage_V: 3 },
    { t: '300ms', current: '8 mA', voltage: '3.1V' },
  ] } })
  const data = convertData(source, { time: 'μs', current: 'A', voltage: 'mV' })
  assert.equal(dataCsv(data), 'time_s,current_mA,voltage_V\r\n0.000001,50,3.1\r\n0.02,2,3\r\n0.3,8,3.1\r\n')
})

test('bad JSONL lines are counted, and missing times switch the entire series to source indices', () => {
  const data = convertData([
    '{"timestamp":0,"current":0,"voltage":3.29}',
    '{"current":2,"voltage":3.3',
    '{"voltage":3.25,"current":null}',
    '{"timestamp":5,"current":"1e309","voltage":false}',
    '{"timestamp":6,"current":5,"voltage":"0x10"}',
  ].join('\n'))
  assert.equal(data.format, 'JSONL')
  assert.equal(data.skipped, 2)
  assert.equal(data.invalid, 3)
  assert.equal(data.current, 2)
  assert.equal(data.voltage, 2)
  assert.equal(data.timed, false)
  assert.equal(dataCsv(data), 'sample,current_mA,voltage_V\r\n1,0,3.29\r\n3,,3.25\r\n5,5,\r\n')
  assert.equal(dataCsv(data, 'current'), 'sample,current_mA\r\n1,0\r\n,\r\n3,\r\n,\r\n5,5\r\n')
  assert.equal(dataCsv(data, 'voltage'), 'sample,voltage_V\r\n1,3.29\r\n,\r\n3,3.25\r\n,\r\n5,\r\n')
})

test('failed samples break a plotted line, interleaved diagnostic messages do not', () => {
  const data = convertData('I=1\ndebug: 200\nI=2\nI=bad\nI=3')
  assert.equal(dataCsv(data), 'sample,current_mA\r\n1,1\r\n3,2\r\n5,3\r\n')
  assert.equal(dataCsv(data, 'current'), 'sample,current_mA\r\n1,1\r\n3,2\r\n,\r\n5,3\r\n')
})

test('conflicting channels are never silently merged and envelope timestamps do not mask samples', () => {
  assert.throws(() => convertData('{"a":{"current":3},"b":{"I":4}}'), /冲突/)
  assert.throws(() => convertData('t=1 I=2 I=3'), /重复/)
  const data = convertData('{"timestamp":1000,"samples":[{"t":1,"I":4},{"t":2,"I":5}]}')
  assert.equal(dataCsv(data), 'time_s,current_mA\r\n1,4\r\n2,5\r\n')
  assert.equal(convertData('{"t":12,"data":{"current":18}}').rows[0].time, 12)
})

test('CSV quoting, comments and malformed records never shift columns or leak arbitrary text', () => {
  const data = convertData([
    '# source',
    '"time (ms)","current (mA)",voltage_V,note',
    '0,1.2,3.3,"hello, world"',
    '10,2,3.4,extra,field',
    '20,=FORMULA(),3.1,"secret"',
    '30,1.8,2.9,"private"',
  ].join('\r\n'))
  assert.equal(data.format, 'CSV')
  assert.equal(data.skipped, 1)
  assert.equal(data.invalid, 1)
  assert.equal(dataCsv(data), 'time_s,current_mA,voltage_V\r\n0,1.2,3.3\r\n0.02,,3.1\r\n0.03,1.8,2.9\r\n')
  assert.throws(() => convertData('time,I,I\n0,1,2'), /重复/)
  assert.throws(() => convertData('time,I\n0,"12'), /引号/)
})

test('TSV keeps a trailing empty cell and semicolon tables recognize labelled units', () => {
  const tsv = convertData('时间(ms)\t电流(A)\t电压(mV)\n0\t0.008\t3000\n5\t0.012\t')
  assert.equal(tsv.format, 'TSV')
  assert.equal(dataCsv(tsv), 'time_s,current_mA,voltage_V\r\n0,8,3\r\n0.005,12,\r\n')
  assert.equal(dataCsv(convertData('t;I;V\n0;0.1A;2V')), 'time_s,current_mA,voltage_V\r\n0,100,2\r\n')
})

test('unlabelled numbers, unrelated properties, bad units and non-finite values are not guessed', () => {
  for (const source of [
    '42,12,22\n43,11,23',
    '{"deviceId":123,"errorCode":100,"revision":4}',
    'current=4.2V voltage=12A',
    'current=NaN voltage=Infinity',
    'I=10mAh V=5V/s',
    'current=20.1.1 voltage=null',
    '[{"current":false},{"voltage":[]},{"I":{}}]',
  ]) assert.throws(() => convertData(source), /未找到有效/, source)
  assert.throws(() => convertData('   '), /没有可处理/)
  assert.throws(() => convertData('\0I=1'), /UTF-8/)
  assert.throws(() => convertData('I=1\n'.repeat(100001)), /10 万/)
  assert.throws(() => convertData('日'.repeat(Math.ceil(dataLimit / 3))), /5 MB/)
})

test('file imports reject oversize before reading, reject invalid encodings and strip BOM', async () => {
  await assert.rejects(readDataFile({ size: dataLimit + 1 }), /5 MB/)
  await assert.rejects(readDataFile(new File([new Uint8Array([255, 255])], 'binary.log')), /UTF-8/)
  assert.equal(await readDataFile(new File(['\ufeff', exampleLog], 'data.log')), exampleLog)
})

test('both templates round-trip and chart files carry only the selected channel in a UTF-8 CSV', async () => {
  const data = convertData(exampleLog)
  for (const template of [csvTemplate, jsonlTemplate]) {
    assert.deepEqual(convertData(template).rows, data.rows)
  }
  for (const kind of ['current', 'voltage']) {
    const file = csvFile(data, 'report.input.json', kind)
    assert.match(file.name, /^report\.input-(电流|电压)\.csv$/)
    assert.equal(file.type, 'text/csv;charset=utf-8')
    assert.deepEqual(new Uint8Array(await file.slice(0, 3).arrayBuffer()), Uint8Array.of(239, 187, 191))
    assert.equal(await file.text(), dataCsv(data, kind))
    assert.equal(convertData(await file.text())[kind], 3)
  }
})

test('standalone HTML runs the same parser, exports a Blob and clears stale downloads', async () => {
  const source = await readFile(new URL('../../web/client/features/issues/data-cleaner.mjs', import.meta.url), 'utf8')
  const html = offlinePage(source)
  const script = html.match(/<script type="module">([\s\S]+)<\/script>/)[1]
  assert.doesNotMatch(html, /<script[^>]+src=|<link |fetch\(/)
  const setup = [
    'export const controls = {}',
    'const document = { getElementById(id) {',
    '  return controls[id] ??= { removeAttribute(name) { delete this[name] } }',
    '} }',
  ].join('\n')
  const { controls } = await import('data:text/javascript;base64,' + Buffer.from(setup + '\n' + script).toString('base64'))
  controls.example.onclick()
  assert.equal(controls.save.hidden, false)
  assert.equal(await (await fetch(controls.save.href)).text(), csvTemplate)
  controls.source.oninput()
  assert.equal(controls.save.hidden, true)
  assert.equal(controls.save.href, undefined)
  controls.file.files = [new File([jsonlTemplate], 'sample.jsonl')]
  await controls.file.onchange()
  assert.equal(await (await fetch(controls.save.href)).text(), csvTemplate)
  controls.source.value = 'invalid data'
  controls.convert.onclick()
  assert.equal(controls.save.hidden, true)
  assert.match(controls.status.textContent, /未找到有效/)
})
