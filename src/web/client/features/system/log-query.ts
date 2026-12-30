import { apiFetch } from '../../core/api'

export type Stream = 'business' | 'operations'
export const levels = { success: '成功', failed: '失败', info: 'INFO', warn: 'WARN', error: 'ERROR', debug: 'DEBUG' }
export type Level = keyof typeof levels
export type Entry = {
  id: number; stream: Stream; time: number; level: Level; source: string; message: string
  actor: number | null; name: string | null; target: string | null; request: string | null
  login: string | null; ip: string | null
  status: number | null; route: string | null; duration: number | null
}
export type Result = { rows: Entry[]; total: number; pageSize: number; page: number; anchor: number; at: number }
export class LogQueryError extends Error {}

export const presets = {
  '': '全部时间', today: '今天', hour: '近 1 小时', day: '近 24 小时', week: '近 7 天', month: '近 30 天',
}
export type TimeRange = keyof typeof presets | { start: string; end: string }
export const defaults = { q: '', source: '', actor: '', level: '', range: '' as TimeRange, page: 1, anchor: 0, at: 0 }
export type Filters = typeof defaults
export const clock = (time: number) => new Date(time).toTimeString().slice(0, 8)
const calendar = new Intl.DateTimeFormat('sv-SE')
export const date = (time: number) => calendar.format(time)

export function logAccount(row: Entry) {
  return row.login || (row.actor ? '#' + row.actor : row.ip ? '未验证身份' : '')
}

export function bounds(range: TimeRange, now: number) {
  if (!range) return {}
  if (typeof range === 'object') {
    // The end input denotes the entire local minute, including the final millisecond.
    return { since: Date.parse(range.start), until: Date.parse(range.end) + 59999 }
  }
  if (range === 'today') return { since: new Date(now).setHours(0, 0, 0, 0) }
  const hours = { hour: 1, day: 24, week: 168, month: 720 }
  return { since: now - hours[range] * 3600000 }
}

async function request(actor: number, stream: Stream, filters: Filters, signal: AbortSignal, batch = false) {
  const { range, at, ...values } = filters
  const query = new URLSearchParams({ stream })
  for (const [key, value] of Object.entries({ ...values, ...bounds(range, at) })) {
    if (value) query.set(key, String(value))
  }
  if (batch) query.set('batch', '1')
  const response = await apiFetch('admin/logs?' + query, {
    headers: { 'X-Sib-Actor': String(actor) },
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
  })
  if ([401, 403, 409].includes(response.status)) throw new LogQueryError('登录状态或权限已变化，请刷新页面')
  if (!response.ok) throw new LogQueryError('日志加载失败，请稍后重试')
  return response.json()
}

export async function fetchPage(actor: number, stream: Stream, filters: Filters, signal: AbortSignal): Promise<Result> {
  // Freeze rolling presets when paging through or exporting a snapshot.
  const at = filters.at || Date.now()
  const data = await request(actor, stream, { ...filters, at }, signal)
  return { ...data, at }
}

export async function* fetchBatches(actor: number, stream: Stream, filters: Filters, result: Result, signal: AbortSignal) {
  let { anchor, total } = result
  while (total > 0) {
    const query = { ...filters, anchor, page: 1, at: result.at }
    const { rows }: { rows: Entry[] } = await request(actor, stream, query, signal, true)
    if (!rows.length || rows.length > total || rows[0].id > anchor) throw new LogQueryError('日志已变化，请刷新后重试')
    yield rows
    total -= rows.length
    anchor = rows[rows.length - 1].id - 1
  }
}
