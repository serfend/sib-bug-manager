import express from 'express'
import { check, hasAccess } from '../workspace/workspace-rules.mjs'
import { libraryQuery, librarySearchQuery } from '../workspace/test-library.mjs'
import { sqliteSyncSource } from '../sqlite/sync-source.mjs'
import { committedChange, createWorkspaceSync } from '../sync/workspace-sync.mjs'
import { openWorkspaceEvents } from '../sync/workspace-events.mjs'
import { installAccounts } from './accounts.mjs'
import { sqliteMail } from '../sqlite/mail.mjs'
import { createMailService } from '../notifications/mail.mjs'
import { createMailNotifier } from '../notifications/mail-notifier.mjs'
import { mountAdminMail } from './mail.mjs'
import { mountMailPreferences } from './mail-preferences.mjs'
import { mountSharedViews } from './shared-views.mjs'
import { mountTeamTools } from './team-tools.mjs'
import { mountAttachments } from './attachments.mjs'
import { mountStepEvidence } from './step-evidence.mjs'
import { createEventStreams } from './event-streams.mjs'

export async function mountWorkspace(app, store, transport, issueNotifications, updates, { key, send }) {
  const router = express.Router()
  const sync = createWorkspaceSync(store.sync ? null : sqliteSyncSource(store))
  const broadcast = (change) => {
    if (!store.sync) sync.record(change)
    events.broadcast()
  }
  const accounts = installAccounts(router, store, () => broadcast({ directory: true }), updates)
  const storage = store.mail ?? sqliteMail(store, accounts)
  const mail = createMailService({ storage, key, send })
  const reminders = key && createMailNotifier({ storage, mail })
  mountAdminMail(router, mail, accounts)
  mountMailPreferences(router, { storage, mail, key })
  mountSharedViews(router, store, accounts)
  mountTeamTools(router, store, accounts)
  const streams = createEventStreams(accounts, store.eventTransport?.audience)
  router.get('/api/sync', async (req, res) => {
    res.json(store.sync
      ? await store.sync(sync, req.query, req.sibSession)
      : await sync.read(req.sibActor, req.query))
  })
  router.get('/api/workspace', async (req, res) =>
    res.json({ ...await store.snapshot(req.sibActor, req.sibSession), teamOnly: true }))
  router.get('/api/test-library', async (req, res) => {
    const query = libraryQuery(req.query)
    res.json(await store.libraryPage(req.sibActor, query, req.sibSession))
  })
  router.get('/api/test-library/search', async (req, res) => {
    res.json(await store.librarySearch(req.sibActor, librarySearchQuery(req.query), req.sibSession))
  })
  router.get('/api/events', streams.connect)
  router.post('/api/changes', async (req, res) => {
    if (!req.is('application/json') || !req.body) return res.sendStatus(400)
    const input = { ...req.body, actor: req.sibActor.id }
    // Only the committing request publishes. Failed batches discard all staged events.
    const staged = issueNotifications || reminders ? [] : undefined
    const result = await store.mutate(input, req.sibSession, staged)
    res.json({ result })
    broadcast(committedChange(input, result))
    if (staged?.length) {
      issueNotifications?.enqueue(staged)
      reminders?.enqueue(staged)
    }
  })
  router.use('/api/issues/:id/attachments', (req, _res, next) => {
    if (store.attachments) return next() // PG rechecks inside the attachment transaction.
    const id = Number(req.params.id)
    req.recheckAccess = () => {
      const actor = accounts.current(req)
      check(actor, '请先登录', 401)
      const issue = Number.isSafeInteger(id) && store.getIssue(id)
      check(issue && hasAccess(actor, issue.project), '缺陷不存在或无权访问', 404)
      req.sibActor = actor
    }
    req.recheckAccess()
    next()
  })
  mountStepEvidence(router, store, accounts)
  mountAttachments(router, { ...store, broadcast })
  app.use('/team', router)
  const events = await openWorkspaceEvents({
    notify: streams.notify,
    transport: transport ? {
      version: store.eventTransport.version,
      listen: (...args) => transport.listen(...args),
      publish: (origin) => transport.publish(origin),
    } : store.eventTransport,
  })
  return {
    endStreams: streams.endStreams,
    close() {
      streams.endStreams()
      issueNotifications?.close()
      reminders?.close()
      const pending = events.close()
      return pending ? pending.finally(() => store.close()) : store.close()
    },
  }
}
