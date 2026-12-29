import { check } from '../workspace/workspace-rules.mjs'
import { checkRevision, checkViewAccess, viewResult, viewsTable } from '../workspace/shared-views.mjs'

function sqliteViews(store, accounts) {
  const { db } = store
  db.exec(viewsTable)
  const read = db.prepare('SELECT member,rev,payload FROM shared_views WHERE project=? AND member IN (0,?)')
  const insert = db.prepare('INSERT INTO shared_views(project,member,rev,payload) VALUES (?,?,1,?)')
  const update = db.prepare('UPDATE shared_views SET rev=rev+1,payload=? WHERE project=? AND member=? AND rev=?')
  return (input, req) => store.transaction(() => {
    const actor = accounts.current(req)
    const project = input.project ? store.getProjects().find((p) => p.id === input.project) : undefined
    checkViewAccess(actor, input, project)
    const rows = read.all(input.project, actor.id)
    const { result, write } = viewResult(rows, input, project, input.view ? store.getMembers() : [])
    if (write) {
      const { project, member, rev, payload } = write
      if (rev === 0) insert.run(project, member, payload)
      else checkRevision(update.run(payload, project, member, rev).changes === 1)
    }
    return result
  })
}

export function mountSharedViews(router, store, accounts) {
  const run = store.sharedViews
    ? (input, req) => store.sharedViews(input, req.sibSession)
    : sqliteViews(store, accounts)
  const validProject = (value) => Number.isInteger(value) && value >= 0 && value <= 2147483647

  router.get('/api/shared-views', async (req, res) => {
    const { project } = req.query
    check(typeof project === 'string' && /^\d+$/.test(project) && validProject(Number(project)))
    check(req.headers['x-sib-actor'] === String(req.sibActor.id), '请确认当前账号')
    res.json(await run({ project: Number(project), actor: req.sibActor.id }, req))
  })
  router.post('/api/shared-views', async (req, res) => {
    check(req.is('application/json') && req.body && !Array.isArray(req.body))
    const { actor, project, scope, rev, action } = req.body
    check(actor === req.sibActor.id && validProject(project) && Number.isInteger(rev) && rev >= 0)
    check(typeof action === 'string' && (project === 0 ? scope === 'home' : ['personal', 'team'].includes(scope)))
    res.json(await run(req.body, req))
  })
}
