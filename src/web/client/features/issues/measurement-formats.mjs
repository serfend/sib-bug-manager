// @ts-check
export const measurementFormats = [
  { extension: 'csv', delimiter: ',', label: '逗号分隔', type: 'text/csv' },
  { extension: 'txt', delimiter: ' ', label: '空格分隔', type: 'text/plain' },
  { extension: 'tsv', delimiter: '\t', label: '制表符分隔', type: 'text/tab-separated-values' },
  { extension: 'dat', delimiter: ';', label: '分号分隔', type: 'text/plain' },
  { extension: 'log', delimiter: '|', label: '竖线分隔', type: 'text/plain' },
]
export const measurementFormatNames = measurementFormats.map(({ extension }) => extension.toUpperCase()).join('、')

const examples = {
  current: { name: '电流', unit: 'mA', values: [25, 26, 42, 38, 31, 26, 25] },
  voltage: { name: '电压', unit: 'V', values: [3.31, 3.30, 3.22, 3.24, 3.28, 3.30, 3.31] },
}

/** @param {import('./measurement-series.mjs').MeasurementKind} kind @param {typeof measurementFormats[number]} format */
export function measurementTemplate(kind, { extension, delimiter, type }) {
  const { name, unit, values } = examples[kind]
  const rows = [
    ['时间(ms)', name + '(' + unit + ')'],
    ...values.map((value, index) => [index * 10, value]),
  ]
  const text = rows.map((row) => row.join(delimiter)).join('\r\n')
  return new File(['\ufeff', text, '\r\n'], name + '导入模板.' + extension, { type: type + ';charset=utf-8' })
}
