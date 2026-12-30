import { check } from '../workspace/workspace-rules.mjs'

const event = ({ data, id, rev }) => ({ ...JSON.parse(data), id, rev })

export function mountCalendar(router, calendar, holidays) {
  router.get('/api/admin/calendar', async (req, res) => {
    res.json(await holidays.settings(req))
  })
  router.post('/api/admin/calendar', async (req, res) => {
    check(req.is('application/json') && req.body?.actor === req.sibActor.id, '请刷新页面后重试', 409)
    const result = await holidays.settings(req, req.body)
    if (req.body.action === 'sync') req.sibResult = result.checks[req.body.year]
    res.json(result)
  })
  router.get('/api/calendar', async (req, res) => {
    res.set('Cache-Control', 'no-store')
    const { from, to } = req.query
    const rows = await calendar({ action: 'list', from, to }, req)
    res.json({ events: rows.map(event), holidays: await holidays.days(from, to) })
  })
  router.post('/api/calendar', async (req, res) => {
    check(req.is('application/json') && req.body && req.body.action !== 'list', '请求格式不正确')
    await holidays.validate(req.body)
    const [row] = await calendar(req.body, req)
    check(row, '日程已更新或删除，请关闭后重新打开', 409)
    res.json(req.body.action === 'delete' ? { id: row.id } : event(row))
  })
}
