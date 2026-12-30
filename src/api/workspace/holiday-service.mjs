import { chinaYear, firstNoticeYear, holidayMap, workingDay } from '../../shared/holidays.mjs'
import { validDate } from '../../shared/defect-fields.mjs'
import { bundledNotices, loadNotices } from './holiday-notice.mjs'
import { check } from './workspace-rules.mjs'
import { isAdmin } from '../../shared/permissions.mjs'

export const holidaySchema = `CREATE TABLE IF NOT EXISTS calendar_settings (
  id integer PRIMARY KEY CHECK (id = 1), data text NOT NULL
)`

const baseline = bundledNotices()
const hour = 3600000

export function checkCalendarAdmin(req, actor) {
  check(actor && actor.id === req.sibActor.id, '登录已失效，请重新登录', 401)
  check(isAdmin(actor), '需要管理员权限', 403)
}

export function readSettings(row) {
  const value = row ? JSON.parse(row.data) : {}
  return { rev: 0, automatic: true, nextSync: 0, checks: {}, overrides: {}, ...value, years: { ...baseline, ...value.years } }
}

function edit(settings, input) {
  check(input.rev === settings.rev, '配置已由其他管理员修改，请重新确认', 409)
  if (input.action === 'automatic') {
    check(typeof input.enabled === 'boolean')
    settings.automatic = input.enabled
    settings.nextSync = 0
  } else {
    const { date, name, work } = input
    check(typeof date === 'string' && validDate(date) && Number(date.slice(0, 4)) >= firstNoticeYear &&
      Number(date.slice(0, 4)) <= chinaYear() + 1, '调整日期无效')
    if (input.action === 'restore') {
      check(settings.overrides[date], '该日期没有自定义调整')
      delete settings.overrides[date]
    } else {
      check(input.action === 'adjust' && typeof work === 'boolean', '请选择调整类型')
      check(typeof name === 'string' && name.trim() && name.length <= 24 && !/[\p{Cc}\p{Cf}]/u.test(name), '请填写 1 至 24 字的调整名称')
      settings.overrides[date] = { name: name.trim(), work }
    }
  }
  settings.rev++
}

// Do not hold a database transaction while downloading. Claim a short lease in
// the database so replicas of the same team do not all poll the source.
export function createHolidayService(storage, request = fetch) {
  const controller = new AbortController()
  let timer, task
  async function sync(years, req) {
    const start = Date.now()
    let results
    try {
      results = await loadNotices(years, request, controller.signal)
    } catch {
      results = Object.fromEntries(years.map(y => [y, { error: '未能获取中国政府网政策目录' }]))
    }
    if (controller.signal.aborted) return
    return storage(req, state => {
      if (!req && !state.automatic) return
      const at = Date.now()
      for (const year of years) {
        if (state.checks[year]?.at > start) continue
        const { notice, error, missing } = results[year]
        state.checks[year] = { at, error, missing }
        if (notice) state.years[year] = { ...notice, syncedAt: at }
      }
      if (!req) {
        const failed = years.some(y => results[y].error)
        // Next 03:00 in China, regardless of the host's time zone.
        state.nextSync = failed ? at + hour : (Math.floor((at + 5 * hour) / (24 * hour)) + 1) * 24 * hour - 5 * hour
      }
    })
  }
  async function automatic() {
    const now = Date.now()
    const due = state => state.automatic && state.nextSync <= now
    if (!due(await storage())) return
    let claimed = false
    await storage(undefined, state => {
      if (!due(state)) return
      state.nextSync = now + 5 * 60000
      claimed = true
    })
    const year = chinaYear(now)
    if (claimed) await sync([year, year + 1])
  }
  function tick() {
    if (controller.signal.aborted || task) return
    task = automatic().catch(() => console.warn('日历配置：自动同步未完成')).finally(() => {
      task = undefined
      if (!controller.signal.aborted) timer = setTimeout(tick, 60000).unref()
    })
  }
  return {
    start() { timer = setTimeout(tick, 3000).unref() },
    async close() {
      controller.abort()
      clearTimeout(timer)
      await task
    },
    automatic,
    async settings(req, input) {
      if (!input) return storage(req)
      if (input.action === 'sync') {
        const { year } = input
        check(Number.isInteger(year) && year >= firstNoticeYear && year <= chinaYear() + 1, '年份超出范围')
        await storage(req)
        return sync([year], req)
      }
      const state = await storage(req, value => edit(value, input))
      if (input.action === 'automatic' && input.enabled && timer) {
        clearTimeout(timer)
        tick()
      }
      return state
    },
    async days(from, to) {
      const { years, overrides } = await storage()
      return Object.fromEntries(Object.entries(holidayMap(years, overrides)).filter(([date]) => date >= from && date <= to))
    },
    async validate(input) {
      if (input.repeat !== 'weekdays' || input.action === 'delete') return
      check(typeof input.startDate === 'string' && validDate(input.startDate) &&
        typeof input.until === 'string' && validDate(input.until), '重复日期范围无效')
      const { years, overrides } = await storage()
      const days = holidayMap(years, overrides)
      let time = Date.parse(input.startDate)
      const end = Date.parse(input.until)
      while (time <= end && !workingDay(new Date(time).toISOString().slice(0, 10), days)) time += 86400000
      check(time <= end, '重复日期范围内没有工作日')
    },
  }
}
