import { check } from '../workspace/workspace-rules.mjs'
import { hasAccess } from '../../shared/permissions.mjs'

function disconnect(res) {
  const controller = new AbortController()
  res.once('close', () => controller.abort())
  return controller.signal
}

export function mountModel(router, model, accounts) {
  const path = '/api/admin/model'
  router.use(path, async (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    check(req.sibActor.id === await accounts.founder(), '仅建队的超级管理员可管理模型设置', 403)
    if (req.method === 'POST') check(req.body.actor === req.sibActor.id, '请确认当前账号', 409)
    next()
  })
  router.get(path, async (_req, res) => res.json(await model.settings()))
  router.post(path, async (req, res) => res.json(await model.save(req.sibSession, req.body)))
  router.post(path + '/test', async (req, res) => {
    await model.test(req.body, disconnect(res))
    res.json({ ok: true })
  })
  router.get('/api/knowledge', async (req, res) => {
    const project = Number(req.query.project)
    check(Number(req.query.actor) === req.sibActor.id && Number.isSafeInteger(project) && project > 0 &&
      project <= 2147483647 && hasAccess(req.sibActor, project), '无权访问该知识库', 403)
    res.json(await model.knowledge.list(project, req.query.compact === '1'))
  })
  router.post(path + '/build', async (req, res) => {
    const { project } = req.body
    check(Number.isSafeInteger(project) && project > 0 && project <= 2147483647 && hasAccess(req.sibActor, project),
      '项目无效')
    await model.knowledge.retry(project)
    res.json({ ok: true })
  })
  router.post('/api/similarity', async (req, res) => {
    check(req.is('application/json') && req.body, '请求格式不正确')
    res.json(await model.analyze(req.sibActor, req.sibSession, req.body, disconnect(res)))
  })
}
