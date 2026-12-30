import test from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { openStore } from '../../api/store.mjs'
import { sqliteAccounts } from '../../api/sqlite/sqlite-accounts.mjs'
import { sqliteAttachments } from '../../api/sqlite/sqlite-attachments.mjs'
import { sqliteCalendar, sqliteHolidays } from '../../api/sqlite/calendar.mjs'
import { createHolidayService } from '../../api/workspace/holiday-service.mjs'
import { loadNotices, noticeIndex, parseNotice } from '../../api/workspace/holiday-notice.mjs'
import { chinaYear } from '../../shared/holidays.mjs'
import { openTeamPostgres } from '../../api/postgres/store.mjs'
import { migrateTeam } from '../../api/postgres/import.mjs'
import { isolated, temporaryCluster } from '../fixtures/postgres-cluster.mjs'
import { scheduleError } from '../../shared/calendar.mjs'
import { addDays, addMonths, calendarRange, personalEntries, weekStart } from '../../web/client/features/calendar/model.mjs'

const schedule = {
  title: '回归复盘', startDate: '2028-01-31', endDate: '2028-01-31', startTime: '10:00', endTime: '11:00',
  notes: '', location: '', repeat: 'none', until: '',
}

const title = year => '国务院办公厅关于' + year + '年部分节假日安排的通知'
function article(year) {
  return `<div id="UCAP-CONTENT"><b>${title(year)}</b>
    一、元旦：${year - 1}年12月31日至${year}年1月2日放假，共3天。
    二、春节：1月28日（星期二）至2月4日放假调休，共8天。1月26日、2月8日上班。
    三、清明节：4月4日至6日放假，共3天。四、劳动节：5月1日至5日放假，共5天。
    五、端午节：5月31日至6月2日放假，共3天。
    六、中秋节、国庆节：10月1日至8日放假调休，共8天。9月28日、10月11日上班。</div>`
}
const record = year => ({
  TITLE: title(year), URL: 'https://www.gov.cn/zhengce/content/202411/content_' + year + '.htm', DOCRELPUBTIME: '2024-11-12',
})

test('official notices: cross-year and joint holidays, malformed data and untrusted sources', async () => {
  const html = article(2025)
  const parsed = parseNotice(html, 2025)
  assert.deepEqual(parsed[0].rest, ['2024-12-31', '2025-01-01', '2025-01-02'])
  assert.deepEqual(parsed[1].work, ['2025-01-26', '2025-02-08'])
  assert.equal(parsed.at(-1).rest.length, 8)
  for (const invalid of [html.replace('共3天', '共4天'), html.replace('清明节', '未知'),
    html.replace('10月11日', '10月8日'), html.replace('2月8日', '2月30日'), html.replace('上班', '另行通知上班')])
    assert.throws(() => parseNotice(invalid, 2025))
  assert.throws(() => parseNotice(html, 2026))
  const visited = []
  const result = await loadNotices([2025, 2026], async url => {
    visited.push(url)
    return Response.json([{ ...record(2025), URL: 'https://example.com/notice' }])
  })
  assert.deepEqual(visited, [noticeIndex])
  assert.ok(result[2025].error)
  assert.ok(result[2026].missing)
})

async function holidayContract(store, accounts, owner, reader) {
  const storage = store.holidays ?? sqliteHolidays(store, { current: req => accounts.current(req.sibSession) })
  const visited = []
  let broken = false
  const service = createHolidayService(storage, async (url, options) => {
    assert.equal(options.redirect, 'error')
    visited.push(url)
    if (broken) throw Error('offline')
    if (url === noticeIndex) return Response.json([record(chinaYear()), record(chinaYear() + 1), record(2025)])
    return new Response(article(Number(url.match(/(\d{4})\.htm/)[1])))
  })
  const save = { action: 'adjust', date: '2025-01-26', work: false, name: '团建休息', rev: 0 }
  await assert.rejects(service.settings(reader, save), { status: 403 })
  await assert.rejects(service.settings(owner, { ...save, date: '2025-02-29' }), { status: 400 })
  await service.settings(owner, save)
  await assert.rejects(service.settings(owner, save), { status: 409 })
  await service.automatic()
  await service.automatic()
  assert.equal(visited.length, 3)
  const annual = await service.settings(owner, { action: 'sync', year: 2025 })
  assert.ok(annual.years[2025].syncedAt)
  assert.equal(annual.overrides[save.date].name, save.name)
  broken = true
  const stale = await service.settings(owner, { action: 'sync', year: 2025 })
  assert.ok(stale.checks[2025].error)
  assert.deepEqual(stale.years[2025], annual.years[2025])
  const week = { ...schedule, startDate: '2025-01-26', endDate: '2025-01-26', repeat: 'weekdays', until: '2025-01-29' }
  const occurrences = async () => personalEntries([week], week.startDate, week.until,
    await service.days(week.startDate, week.until)).map(i => i.start)
  assert.deepEqual(await occurrences(), ['2025-01-27'])
  await assert.rejects(service.validate({ ...week, until: week.startDate }), { status: 400 })
  await service.settings(owner, { action: 'restore', date: save.date, rev: 1 })
  assert.deepEqual(await occurrences(), ['2025-01-26', '2025-01-27'])
  await service.settings(owner, { action: 'automatic', enabled: false, rev: 2 })
  const before = visited.length
  await service.automatic()
  assert.equal(visited.length, before)
  await service.close()
}

test('calendar months, leap days, inclusive repetitions and exclusive midnight', () => {
  assert.equal(weekStart('2027-01-03'), '2026-12-28')
  assert.equal(addDays('2026-12-31', 1), '2027-01-01')
  assert.equal(addMonths('2028-01-31', 1), '2028-02-29')
  assert.deepEqual(calendarRange('2028-02-02'), {
    first: '2028-02-01', last: '2028-02-29', from: '2028-01-31', to: '2028-03-07',
  })
  const entries = (patch, from = '2028-01-31', to = '2028-04-30') =>
    personalEntries([{ ...schedule, id: 'one', rev: 1, ...patch }], from, to)
  assert.deepEqual(entries({ repeat: 'monthly', until: '2028-04-30' }).map(i => i.start), ['2028-01-31', '2028-03-31'])
  assert.deepEqual(entries({ repeat: 'weekly', until: '2028-02-14' }, '2028-02-01').map(i => i.start),
    ['2028-02-07', '2028-02-14'])
  assert.equal(entries({ repeat: 'weekdays', until: '2028-02-06' }).length, 5)
  assert.equal(entries({ endDate: '2028-02-01', endTime: '00:00' })[0].end, '2028-01-31')
  assert.equal(entries({ endDate: '2028-02-01', endTime: '00:00' }, '2028-02-01').length, 0)
  assert.equal(scheduleError({ ...schedule, startTime: '', endTime: '' }), '')
  for (const patch of [{ title: '  ' }, { startTime: '24:00' }, { endTime: '' }, { endTime: '10:00' },
    { endDate: '2028-01-01' }, { endDate: '2028-02-30' }, { repeat: 'weekly' },
    { repeat: 'daily', endDate: '2028-02-01', until: '2028-03-01' }]) assert.ok(scheduleError({ ...schedule, ...patch }))
})

async function contract(store) {
  const accounts = store.accounts ?? sqliteAccounts(store)
  const execute = store.calendar ?? sqliteCalendar(store, { current: req => accounts.current(req.sibSession) })
  const expires = Date.now() + 60000
  async function register(login, details) {
    const id = await accounts.register({ ...details, login, name: login, salt: 'test', hash: Buffer.from('test') },
      { digest: login, previous: '', expires })
    return { sibSession: login, sibActor: { id } }
  }
  const owner = await register('owner', { first: true, project: 'A' })
  await accounts.createInvite('owner', { code: 'invite', project: 1, role: '开发工程师', expires })
  const reader = await register('reader', { code: 'invite' })
  await holidayContract(store, accounts, owner, reader)
  const read = { action: 'list', from: '2028-02-01', to: '2028-02-29' }
  const create = { action: 'create', ...schedule, repeat: 'weekly', until: '2028-02-07' }
  const [{ id, rev }] = await execute(create, reader)
  assert.equal(rev, 1)
  assert.deepEqual(await execute(read, owner), [])
  assert.equal((await execute(read, reader)).length, 1)
  assert.deepEqual(await execute({ ...read, from: '2028-02-08' }, reader), [])
  const update = { ...create, action: 'update', title: '新的复盘', id, rev }
  const remove = { action: 'delete', id, rev }
  assert.deepEqual(await execute(update, owner), [])
  assert.deepEqual(await execute(remove, owner), [])
  const [changed] = await execute(update, reader)
  assert.equal(changed.rev, 2)
  assert.equal(JSON.parse(changed.data).title, update.title)
  assert.deepEqual(await execute(update, reader), [])
  assert.deepEqual(await execute(remove, reader), [])
  assert.equal((await execute({ ...remove, rev: 2 }, reader)).length, 1)
  assert.deepEqual(await execute(read, reader), [])
  await assert.rejects(async () => execute({ ...create, startTime: '15:00' }, reader), { status: 400 })
  await assert.rejects(async () => execute({ ...read, to: '2029-02-01' }, reader), { status: 400 })
}

test('SQLite: private schedules are scoped to the account and revision', async t => {
  const store = openStore(':memory:')
  t.after(() => store.close())
  await contract(store)
})

test('PostgreSQL: private schedules are scoped to the account and revision', isolated, async t => {
  const { url } = await temporaryCluster(t)
  const store = await openTeamPostgres(url)
  try { await contract(store) } finally { await store.close() }
})

test('SQLite to PostgreSQL preserves private events and revision numbers', isolated, async t => {
  const { root, url } = await temporaryCluster(t)
  const filename = join(root, 'calendar.sqlite')
  const store = openStore(filename)
  try {
    sqliteAttachments(store)
    const accounts = sqliteAccounts(store)
    const id = accounts.register({ first: true, project: 'A', login: 'owner', name: 'Owner', salt: 'test', hash: Buffer.from('test') },
      { digest: 'owner', previous: '', expires: Date.now() + 60000 })
    const execute = sqliteCalendar(store, { current: () => accounts.current('owner') })
    const req = { sibActor: { id } }
    const storage = sqliteHolidays(store, { current: () => accounts.current('owner') })
    await createHolidayService(storage).settings(req, { action: 'adjust', date: '2025-01-03', rev: 0, name: '团队休假', work: false })
    const [created] = execute({ ...schedule, action: 'create' }, req)
    execute({ ...schedule, action: 'update', id: created.id, rev: 1, notes: '第二版' }, req)
  } finally { store.close() }
  const counts = await migrateTeam({ filename, url, importing: true })
  assert.equal(counts.calendar_events, 1)
  assert.equal(counts.calendar_settings, 1)
  assert.deepEqual(await migrateTeam({ filename, url }), counts)
})
