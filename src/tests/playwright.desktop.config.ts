import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './desktop',
  testMatch: '**/*.e2e.ts',
  workers: 1,
  timeout: 35000,
  outputDir: '.results/desktop',
})
