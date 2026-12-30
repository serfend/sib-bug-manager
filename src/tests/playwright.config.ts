import { defineConfig } from '@playwright/test'
import { apiHost } from './browser/hosts'

export default defineConfig({
  testDir: './browser',
  outputDir: '.results/ui',
  testMatch: '**/*.spec.ts',
  workers: 1,
  projects: [
    { name: 'team', testMatch: '**/team.spec.ts' },
    { name: 'workflows', testIgnore: '**/team.spec.ts', dependencies: ['team'] },
  ],
  timeout: 25000,
  use: {
    baseURL: apiHost,
    viewport: { width: 1440, height: 900 },
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'node ../web/server.mjs',
    env: { PORT: new URL(apiHost).port, SIB_DB: ':memory:', SIB_CHAT_ICE_SERVERS: '[]' },
    url: apiHost + '/api/health',
  },
})
