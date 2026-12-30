import { downloadCsv } from '../../core/csv'
import { stamp } from '../../core/time'
import { clock, type Metric, type Point, type Snapshot } from './monitor'

export type Series = { key: Metric; label: string; name: string; color: string }
export type Chart = { title: string; rate?: boolean; lines: Series[] }
export const charts: Chart[] = [
  { title: 'CPU 使用率', lines: [
    { key: 'cpu', label: '主机', name: '主机 CPU', color: '#326cf1' },
    { key: 'service', label: '服务进程', name: '服务进程 CPU', color: '#11a6aa' },
  ] },
  { title: '容量使用率', lines: [
    { key: 'memory', label: '内存', name: '内存使用率', color: '#07a478' },
    { key: 'disk', label: '硬盘', name: '硬盘使用率', color: '#e98c1b' },
  ] },
  { title: '硬盘读写', rate: true, lines: [
    { key: 'read', label: '读取', name: '硬盘读取', color: '#e98c1b' },
    { key: 'write', label: '写入', name: '硬盘写入', color: '#3777ef' },
  ] },
  { title: '网络流量', rate: true, lines: [
    { key: 'receive', label: '接收', name: '网络接收', color: '#8056de' },
    { key: 'send', label: '发送', name: '网络发送', color: '#0ca69a' },
  ] },
]

export const reading = (point: Point, peak: boolean) => peak && point.peak ? point.peak : point.avg

const calendar = new Intl.DateTimeFormat('sv-SE')
export const monthDay = (time: number) => calendar.format(time).slice(5).replace('-', '/')
export const intervalLabel = (step: number) => step >= 3600000 ? step / 3600000 + ' 小时'
  : step >= 60000 ? step / 60000 + ' 分钟' : step / 1000 + ' 秒'

export function pointTime({ from, time }: Point, step: number) {
  const long = step >= 3600000
  const label = (at: number) => long ? monthDay(at) + ' ' + clock(at).slice(0, 5) : clock(at)
  if (from == null || from === time || label(from) === label(time)) return label(time)
  const end = long && monthDay(from) === monthDay(time) ? clock(time).slice(0, 5) : label(time)
  return label(from) + ' 至 ' + end
}

export function exportMetrics(data: Snapshot, minutes: number, details: boolean, peak: boolean) {
  const { latest, summary, points, step } = data
  const metrics = charts.flatMap(chart => chart.lines.map(line => ({ ...line, unit: chart.rate ? 'B/s' : '%' })))
  const date = calendar.format(latest.time)
  const period = minutes > 1440 ? minutes / 1440 + '天' : minutes + '分钟'
  const filename = '运维指标-' + period + '-' + date + '_' + clock(latest.time).replaceAll(':', '')
  if (details) {
    downloadCsv(filename + '-明细', [
      ['指标', '单位', '最新采样时间', '最新值', '时段均值', '时段峰值', '峰值时间'],
      ...metrics.map(({ key, name, unit }) => [
        name, unit, stamp(latest.time), latest.values[key] ?? '', summary.avg[key] ?? '', summary.peak[key] ?? '',
        summary.peakAt[key] == null ? '' : stamp(summary.peakAt[key]),
      ]),
    ])
    return
  }
  const grouped = step > 5000
  const mode = grouped ? intervalLabel(step).replace(' ', '') + '分段' + (peak ? '峰值' : '均值') : '采样值'
  downloadCsv(filename + '-' + mode, [
    [...(grouped ? ['分段首次采样时间', '分段最后采样时间'] : ['采样时间']), ...metrics.map(({ name, unit }) => name + ' (' + unit + ')')],
    ...points.map(point => [
      ...(grouped ? [point.from == null ? '' : stamp(point.from)] : []),
      stamp(point.time), ...metrics.map(({ key }) => reading(point, peak)[key] ?? ''),
    ]),
  ])
}
