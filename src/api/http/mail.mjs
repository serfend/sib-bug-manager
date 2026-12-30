import { check } from '../workspace/workspace-rules.mjs'

// Mounted after the authenticated admin and JSON middleware in installAccounts.
export function mountAdminMail(router, mail, accounts) {
  router.use('/api/admin/mail', async (req, _res, next) => {
    check(req.sibActor.id === await accounts.founder(), '仅建队的超级管理员可管理系统邮箱', 403)
    if (req.method === 'POST') {
      check(req.body.actor === req.sibActor.id, '请确认当前账号', 409)
      check(Number.isSafeInteger(req.body.revision) && req.body.revision >= 0, '邮箱配置版本无效')
    }
    next()
  })
  router.get('/api/admin/mail', async (_req, res) => res.json(await mail.settings()))
  router.post('/api/admin/mail', async (req, res) => res.json(await mail.save(req.sibSession, req.body)))
  router.post('/api/admin/mail/test', async (req, res) => {
    const result = await mail.test(req.body.to, req.body.revision, req.body.scene, req.body.target)
    res.json({ ok: true, ...result })
  })
}
