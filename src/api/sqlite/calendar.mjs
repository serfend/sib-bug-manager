import { calendarQuery, calendarSchema } from '../workspace/calendar.mjs'
import { check } from '../workspace/workspace-rules.mjs'
import { holidaySchema, readSettings, checkCalendarAdmin } from '../workspace/holiday-service.mjs'

export function sqliteHolidays(store, accounts) {
  store.transaction(() => store.db.exec(holidaySchema))
  const read = store.db.prepare('SELECT data FROM calendar_settings WHERE id=1')
  const save = store.db.prepare(`INSERT INTO calendar_settings(id,data) VALUES (1,?)
    ON CONFLICT(id) DO UPDATE SET data=excluded.data`)
  return (req, change) => store.transaction(() => {
    if (req) checkCalendarAdmin(req, accounts.current(req))
    const state = readSettings(read.get())
    if (change) {
      change(state)
      save.run(JSON.stringify(state))
    }
    return state
  })
}

export function sqliteCalendar(store, accounts) {
  store.transaction(() => store.db.exec(calendarSchema))
  return (input, req) => store.transaction(() => {
    const actor = accounts.current(req)
    check(actor && actor.id === req.sibActor.id, '登录已失效，请重新登录', 401)
    const { sql, params } = calendarQuery(actor.id, input)
    const values = Object.fromEntries(params.map((value, i) => ['$' + (i + 1), value]))
    return store.db.prepare(sql).all(values)
  })
}
