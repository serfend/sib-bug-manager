import { randomUUID } from 'node:crypto'
import { validDate } from '../../shared/defect-fields.mjs'
import { scheduleError } from '../../shared/calendar.mjs'
import { check } from './workspace-rules.mjs'

// Personal events never enter shared workspace snapshots or project change feeds.
export const calendarSchema = `
  CREATE TABLE IF NOT EXISTS calendar_events (
    member integer NOT NULL REFERENCES accounts(member), id text NOT NULL, rev integer NOT NULL,
    first_day text NOT NULL, last_day text NOT NULL, data text NOT NULL,
    PRIMARY KEY(member,id)
  );
  CREATE INDEX IF NOT EXISTS calendar_by_date ON calendar_events(member,last_day,first_day);`

export function calendarQuery(member, input) {
  const { action, id, rev } = input
  if (action === 'list') {
    const { from, to } = input
    check(typeof from === 'string' && typeof to === 'string' && validDate(from) && validDate(to) &&
      from <= to && Date.parse(to) - Date.parse(from) <= 92 * 86400000, '日历查询范围无效')
    return {
      sql: 'SELECT id,rev,data FROM calendar_events WHERE member=$1 AND last_day >= $2 AND first_day <= $3 ORDER BY first_day,id',
      params: [member, from, to],
    }
  }
  check(['create', 'update', 'delete'].includes(action), '日程操作无效')
  if (action !== 'create') {
    check(typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id) && Number.isSafeInteger(rev) && rev > 0 && rev < 2147483647,
      '日程编号或版本无效')
    if (action === 'delete') return {
      sql: 'DELETE FROM calendar_events WHERE member=$1 AND id=$2 AND rev=$3 RETURNING id',
      params: [member, id, rev],
    }
  }
  const { title, location, notes, startDate, endDate, startTime, endTime, repeat, until } = input
  const event = { title, location, notes, startDate, endDate, startTime, endTime, repeat, until }
  const error = scheduleError(event)
  check(!error, error)
  event.title = title.trim()
  const fields = [startDate, until || endDate, JSON.stringify(event)]
  return action === 'create' ? {
    sql: `INSERT INTO calendar_events(member,id,rev,first_day,last_day,data) VALUES($1,$2,1,$3,$4,$5)
      RETURNING id,rev,data`,
    params: [member, randomUUID(), ...fields],
  } : {
    sql: `UPDATE calendar_events SET rev=rev+1,first_day=$4,last_day=$5,data=$6
      WHERE member=$1 AND id=$2 AND rev=$3 RETURNING id,rev,data`,
    params: [member, id, rev, ...fields],
  }
}
