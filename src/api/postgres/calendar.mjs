import { calendarQuery } from '../workspace/calendar.mjs'
import { check } from '../workspace/workspace-rules.mjs'
import { requireSession, teamWriter } from './team.mjs'
import { checkCalendarAdmin, readSettings } from '../workspace/holiday-service.mjs'

export function postgresHolidays(db) {
  const write = teamWriter(db)
  return (req, change) => {
    async function run(tx) {
      if (req) checkCalendarAdmin(req, await requireSession(tx, req.sibSession))
      if (change) await tx.query("INSERT INTO calendar_settings(id,data) VALUES (1,'{}') ON CONFLICT DO NOTHING")
      const state = readSettings(await tx.one('SELECT data FROM calendar_settings WHERE id=1' + (change ? ' FOR UPDATE' : '')))
      if (change) {
        change(state)
        await tx.query('UPDATE calendar_settings SET data=$1 WHERE id=1', [JSON.stringify(state)])
      }
      return state
    }
    return change ? write(run, { changed: false }) : db.read(run)
  }
}

export function postgresCalendar(db) {
  const write = teamWriter(db)
  return (input, req) => {
    async function run(tx) {
      const actor = await requireSession(tx, req.sibSession)
      check(actor.id === req.sibActor.id, '登录身份已变化，请刷新页面', 409)
      const { sql, params } = calendarQuery(actor.id, input)
      return tx.all(sql, params)
    }
    return input.action === 'list' ? db.read(run) : write(run, { changed: false })
  }
}
