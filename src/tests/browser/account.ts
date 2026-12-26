import { expect, type Page } from '@playwright/test'
import { apiHost } from './hosts'

export const password = 'SibTrack-test-local-password'
export const api = apiHost + '/team/api/'

// The team project registers both accounts through the UI before running these workflows.
export async function login(page: Page, login = 'wuli') {
  const response = await page.request.post(api + 'auth/login', { data: { login, password } })
  expect(response.ok()).toBeTruthy()
  return (await response.json()).member as number
}

export async function createIssue(page: Page, title: string, fields = {}, project = 1) {
  const response = await page.request.post(api + 'changes', {
    data: { kind: 'create', project, fields: { title, ...fields } },
  })
  expect(response.ok()).toBeTruthy()
  return (await response.json()).result as number
}
