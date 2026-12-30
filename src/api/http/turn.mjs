import { check } from '../workspace/workspace-rules.mjs'

export function mountTurn(router, turn, accounts) {
  const path = '/api/admin/turn'
  router.use(path, async (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    check(req.sibActor.id === await accounts.founder(), '仅建队的超级管理员可管理远程中继', 403)
    if (req.method === 'POST') {
      check(req.body?.actor === req.sibActor.id, '请确认当前账号', 409)
      const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)
      check(req.secure || (local && ['localhost', '127.0.0.1', '[::1]'].includes(req.hostname)),
        '请通过 HTTPS 或本机连接管理中继', 403)
    }
    next()
  })
  router.get(path, async (_req, res) => res.json(await turn.status()))
  router.post(path + '/:action', async (req, res) => {
    const { action } = req.params
    const result = await turn.change(action, req.body)
    if (action === 'agent') return res.attachment('SibTrack-TURN-' + req.body.platform + '.zip').send(result)
    res.json(result)
  })
}
