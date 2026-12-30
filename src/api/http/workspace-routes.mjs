import express from 'express'
import { testDataBytes } from '../../shared/test-data.mjs'
import { libraryQuery, librarySearchQuery } from '../workspace/test-library.mjs'
import { committedChange } from '../sync/workspace-sync.mjs'
import { mountAdminMail } from './mail.mjs'
import { mountModel } from './model.mjs'
import { mountMailPreferences } from './mail-preferences.mjs'
import { mountSharedViews } from './shared-views.mjs'
import { mountTeamTools } from './team-tools.mjs'
import { mountMoments } from './moments.mjs'
import { mountChat } from './chat.mjs'
import { mountTurn } from './turn.mjs'
import { mountCalendar } from './calendar.mjs'
import { mountAttachments } from './attachments.mjs'
import { mountStepEvidence } from './step-evidence.mjs'

// Registration runs synchronously before publishing a new router. Keep storage setup in the host.
export function mountRoutes(router, { store, accounts, storage, mail, model, key, sync, broadcast, notifyChat, notifyMoments, issueNotifications, reminders, views, holidays, turn }) {
  mountModel(router, model, accounts)
  mountAdminMail(router, mail, accounts)
  mountMailPreferences(router, { storage, mail, key, confirmPassword: accounts.confirmPassword })
  mountSharedViews(router, views)
  mountTeamTools(router, store, accounts)
  mountMoments(router, store.moments, notifyMoments)
  mountTurn(router, turn, accounts)
  mountChat(router, store.chat, notifyChat, notifyMoments, turn)
  mountCalendar(router, store.calendar, holidays)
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
  for (const action of ['preview', 'import']) {
    router.post('/api/test-data/' + action, express.json({ limit: testDataBytes + 1024, inflate: false }), async (req, res) => {
      if (!req.is('application/json') || !Number.isSafeInteger(req.body?.project))
        return res.status(400).json({ message: '请选择目标项目' })
      const commit = action === 'import'
      const result = await store.testData(req.sibActor, req.body, req.sibSession, commit)
      res.json(result)
      if (commit) broadcast({ directory: true })
    })
  }
  router.post('/api/changes', async (req, res) => {
    if (!req.is('application/json') || !req.body) return res.sendStatus(400)
    const input = { ...req.body, actor: req.sibActor.id }
    // Only the committing request publishes. Failed batches discard all staged events.
    const staged = issueNotifications || reminders ? [] : undefined
    const result = await store.mutate(input, req.sibSession, staged)
    req.sibResult = result
    res.json({ result })
    broadcast(committedChange(input, result))
    if (staged?.length) {
      issueNotifications?.enqueue(staged)
      reminders?.enqueue(staged)
    }
  })
  mountStepEvidence(router, store, accounts)
  mountAttachments(router, { ...store, broadcast })
}
