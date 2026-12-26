import { fileURLToPath } from 'node:url'
import express from 'express'
import { httpOrigin } from '../shared/http.mjs'

export function webFrontend(assets = express.static(fileURLToPath(new URL('../../dist/', import.meta.url)))) {
  const router = express.Router()
  // Serve the SPA directly: the desktop shell intentionally rejects redirects.
  router.get('/team', (req, _res, next) => {
    req.url = '/index.html'
    next()
  })
  router.use(assets)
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
  app.use(webFrontend())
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
