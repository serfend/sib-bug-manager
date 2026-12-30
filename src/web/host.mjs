import { join } from 'node:path'
import express from 'express'
import { httpOrigin } from '../shared/http.mjs'
import { openUpdates } from '../api/hot-updates.mjs'

export function webFrontend(assets, {
  dist = join(import.meta.dirname, '../../dist'),
  storage = join(dist, '../.data/hot-updates'),
  deployment = 'server',
} = {}) {
  const router = express.Router()
  if (!assets && storage) {
    router.updates = openUpdates(dist, storage, deployment)
    if (router.updates) router.use(router.updates.serve)
  }
  // Serve the SPA directly: the desktop shell intentionally rejects redirects.
  router.get('/team', (req, _res, next) => {
    req.url = '/index.html'
    next()
  })
  router.use(assets ?? express.static(dist))
  return router
}

// A standalone web host needs neither SQLite nor a copy of the API.
export function startFrontend({ port, apiHost }) {
  const app = express()
  if (apiHost) {
    const config = JSON.stringify({ apiHost: httpOrigin(apiHost) })
    app.get('/config.js', (_, res) => {
      res.set('Cache-Control', 'no-store').type('js').send('window.SIB_CONFIG = ' + config)
    })
  }
  app.use(webFrontend(undefined, { storage: null }))
  return new Promise((resolve, reject) => {
    const server = app.listen(port, '127.0.0.1', (error) => {
      if (error) return reject(error)
      resolve({
        url: 'http://127.0.0.1:' + server.address().port,
        close() {
          server.close()
          server.closeAllConnections()
        },
      })
    })
  })
}
