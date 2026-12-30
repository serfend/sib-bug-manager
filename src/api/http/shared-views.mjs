import { check } from '../workspace/workspace-rules.mjs'

export function mountSharedViews(router, run) {
  const validProject = (value) => Number.isInteger(value) && value >= 0 && value <= 2147483647

  router.get('/api/shared-views', async (req, res) => {
    const { project } = req.query
    check(typeof project === 'string' && /^\d+$/.test(project) && validProject(Number(project)))
    check(req.headers['x-sib-actor'] === String(req.sibActor.id), '请确认当前账号')
    res.json(await run({ project: Number(project), actor: req.sibActor.id,
      ...(req.query.transfers === '1' && { transfers: true }),
      ...(req.query.departments === '1' && { departments: true }) }, req))
  })
  router.post('/api/shared-views', async (req, res) => {
    check(req.is('application/json') && req.body && !Array.isArray(req.body))
    const { actor, project, scope, rev, action } = req.body
    check(actor === req.sibActor.id && validProject(project) && Number.isInteger(rev) && rev >= 0)
    check(typeof action === 'string' && (project === 0 ? scope === 'home' : ['personal', 'team'].includes(scope)))
    res.json(await run(req.body, req))
  })
}
