import express from 'express'
import { check, hasAccess } from './workspace/workspace-rules.mjs'
import { sqliteSyncSource } from './sqlite/sync-source.mjs'
import { createWorkspaceSync } from './sync/workspace-sync.mjs'
import { openWorkspaceEvents } from './sync/workspace-events.mjs'
import { installAccounts } from './http/accounts.mjs'
import { sqliteAccounts } from './sqlite/sqlite-accounts.mjs'
import { sqliteMail } from './sqlite/mail.mjs'
import { sqliteModel } from './sqlite/model.mjs'
import { createModelService } from './workspace/model.mjs'
import { createMailService } from './notifications/mail.mjs'
import { createMailNotifier } from './notifications/mail-notifier.mjs'
import { startSuspensionScheduler } from './notifications/suspension-scheduler.mjs'
import { sqliteViews } from './sqlite/shared-views.mjs'
import { sqliteTools } from './sqlite/team-tools.mjs'
import { sqliteChat } from './sqlite/chat.mjs'
import { sqliteCalendar, sqliteHolidays } from './sqlite/calendar.mjs'
import { createHolidayService } from './workspace/holiday-service.mjs'
import { sqliteMoments } from './sqlite/moments.mjs'
import { sqliteAttachments } from './sqlite/sqlite-attachments.mjs'
import { sqliteStepEvidence } from './sqlite/step-evidence.mjs'
import { mountRoutes } from './http/workspace-routes.mjs'
import { loadRoutes } from './hot-routes.mjs'
import { createEventStreams } from './http/event-streams.mjs'
import { createResourceMonitor } from './monitor/resources.mjs'
import { createTurn } from './turn/service.mjs'
import { sqliteHistory } from './monitor/history.mjs'

export async function mountWorkspace(app, store, transport, issueNotifications, updates, { key, send, logs, directory, syncHolidays, holidayFetch, relay }) {
  const router = express.Router()
  const sync = createWorkspaceSync(store.sync ? null : sqliteSyncSource(store))
  const broadcast = (change) => {
    if (!store.sync) sync.record(change)
    if (change?.issues || change?.directory) model.knowledge.wake()
    events.broadcast()
  }
  const identities = store.accounts ?? sqliteAccounts(store)
  const model = createModelService(store.model ?? sqliteModel(store, identities), key)
  const storage = store.mail ?? sqliteMail(store, identities)
  const mail = createMailService({ storage, key, send })
  const accounts = installAccounts(router, identities, () => broadcast({ directory: true }), updates, { mail, key })
  router.get('/api/admin/logs', async (req, res) => {
    res.json(await logs.list(req.query))
  })
  router.get('/api/admin/resources', async (req, res) => {
    res.json(await resources.snapshot(req.query))
  })
  const reminders = key && createMailNotifier({ storage, mail })
  const streams = createEventStreams(accounts, store.eventTransport?.audience)
  router.get('/api/events', streams.connect)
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

  // Own database adapters, authorization, live sessions and streams across route swaps.
  const holidays = createHolidayService(store.holidays ?? sqliteHolidays(store, accounts), holidayFetch)
  const turn = createTurn(relay)
  const context = {
    turn,
    model,
    holidays,
    notifyMoments: streams.moments,
    notifyChat: (...args) => events.chat(...args),
    store: {
      ...store,
      teamTools: store.teamTools ?? sqliteTools(store, accounts),
      chat: store.chat ?? sqliteChat(store, accounts),
      calendar: store.calendar ?? sqliteCalendar(store, accounts),
      moments: store.moments ?? sqliteMoments(store, accounts),
      attachments: store.attachments ?? sqliteAttachments(store),
      stepEvidence: store.stepEvidence ?? sqliteStepEvidence(store),
    },
    views: store.sharedViews ? (input, req) => store.sharedViews(input, req.sibSession) : sqliteViews(store, accounts),
    accounts, storage, mail, key, sync, broadcast, issueNotifications, reminders,
  }
  const builtin = express.Router()
  mountRoutes(builtin, context)
  updates?.bindRoutes(source => loadRoutes(source, context))
  router.use((req, res, next) => {
    if (!req.sibActor) return next()
    return (updates?.routes() ?? builtin)(req, res, next)
  })
  app.use('/team', router)
  const events = await openWorkspaceEvents({
    notify: streams.notify,
    notifyChat: streams.chat,
    waitForListen: !transport,
    transport: transport ? {
      version: store.eventTransport.version,
      listen: (...args) => transport.listen(...args),
      publish: (origin) => transport.publish(origin),
    } : store.eventTransport,
  })
  const resources = createResourceMonitor(directory, store.resourceHistory ?? sqliteHistory(store.db))
  const stopReminders = startSuspensionScheduler(store, broadcast)
  model.knowledge.start()
  if (syncHolidays) holidays.start()
  return {
    endStreams: streams.endStreams,
    close() {
      const saving = Promise.all([stopReminders(), resources.close(), holidays.close(), model.knowledge.close(), turn.close()])
      streams.endStreams()
      issueNotifications?.close()
      reminders?.close()
      const pending = events.close()
      function finish() {
        logs.info('服务', 'SibTrack 服务正在关闭')
        const writing = logs.close()
        return writing ? writing.finally(() => store.close()) : store.close()
      }
      return Promise.all([pending, saving]).finally(finish)
    },
  }
}
