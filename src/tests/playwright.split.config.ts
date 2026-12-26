import { defineConfig } from '@playwright/test'
import base from './playwright.config'
import { apiHost, webHost } from './browser/hosts'

export default defineConfig({
  ...base,
  outputDir: '.results/split',
  testMatch: ['**/*.spec.ts', '**/*.browser.ts'],
  use: { ...base.use, baseURL: webHost },
  webServer: [
    {
      command: 'node ../../release/backend/server.cjs',
      env: {
        HOST: '127.0.0.1',
        PORT: new URL(apiHost).port,
        SIB_DB: ':memory:',
        SIB_CORS_ORIGINS: webHost,
      },
      url: apiHost + '/api/health',
    },
    {
      command: 'node ../web/standalone.mjs',
      env: { SIB_WEB_PORT: new URL(webHost).port, SIB_API_HOST: apiHost + '/' },
      url: webHost,
    },
  ],
})
