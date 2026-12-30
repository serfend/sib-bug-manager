import { expect, test, type Locator, type Page } from '@playwright/test'
import type { Workspace } from '../../shared/workspace-types'
import { api, createIssue, login } from './account'

const button = (root: Page | Locator, name: string) => root.getByRole('button', { name, exact: true })
const region = (page: Page, name: string) => page.getByRole('region', { name, exact: true })
async function versions(page: Page) {
  const target = page.getByRole('button', { name: /^版本(风险|管理)$/ })
  if (!await target.isVisible()) await button(page, '质量分析').click()
  await target.click()
}

async function seed(page: Page) {
  const actor = await login(page)
  async function change(data: object) {
    const response = await page.request.post(api + 'changes', { data })
    expect(response.ok()).toBeTruthy()
    return (await response.json()).result as number
  }
  const project = await change({ kind: 'project', name: '发布核对' + Date.now().toString(36) })
  const save = (input: object) => change({ project, kind: 'testPlan', ...input })
  const previous = await save({ action: 'create', name: '旧版回归', details: {
    owner: actor, targetVersion: 1, category: '发布测试', state: '未开始',
    startDate: '', dueDate: '', actualEnd: '', summary: '',
  } })
  const planId = await save({ action: 'create', name: '发版冒烟' })
  const id = await save({ kind: 'testLibrary', action: 'save', fields: {
    code: 'RC-1', title: '关键登录', module: '登录', maintainer: actor, importance: 1, caseType: '功能测试',
    automated: false, precondition: '', notes: '', steps: [{ description: '登录', expected: '成功' }],
  } })
  await save({ kind: 'testLibrary', action: 'plan', planId, rev: 1, items: [{ id, version: 1 }] })
  for (const name of ['初轮基线', '复核基线']) {
    await save({ kind: 'baseline', action: 'freeze', planId, rev: 2, name, reviewer: actor, description: '' })
  }
  for (const [i, title] of ['重复提交', '无测试环境'].entries()) {
    await save({ action: 'saveCase', planId, rev: 2 + i, fields: { code: 'RC-1' + i, title, module: '' } })
  }
  await save({ action: 'execute', planId, rev: 4, caseId: 2, result: 4 })
  await save({ action: 'execute', planId, rev: 5, caseId: 3, result: 3 })
  await createIssue(page, '提交未去重', {
    version: 0, priority: 0, testLinks: [{ planId, caseId: 2 }, { planId: previous }],
  }, project)
  await page.goto('/#project=' + project)
  await versions(page)
  return planId
}

async function setVersion(page: Page, value: string) {
  await button(page, '编辑计划').click()
  const dialog = page.getByRole('dialog', { name: '计划设置' })
  await dialog.getByLabel('目标版本', { exact: true }).selectOption(value)
  await button(dialog, '保存').click()
  await expect(dialog).toBeHidden()
  await versions(page)
}

test('bind a legacy plan, follow exact review and case targets, retest and unbind', async ({ page }) => {
  const planId = await seed(page)
  const latest = region(page, 'v2.5.0')
  const older = region(page, 'v2.4.1')
  const unbound = region(page, '未绑定版本')
  await expect(latest).toContainText('暂无关联测试计划')
  await expect(latest).toContainText('阻塞缺陷 1 条')
  await expect(older).toContainText('空计划 1')
  await expect(older).toContainText('暂无缺陷记录')
  await expect(region(page, 'v2.4.0')).toContainText('未评估')
  await button(unbound, '测试计划 1').click()
  await unbound.getByRole('button', { name: /发版冒烟/ }).click()
  await expect(page.getByLabel('切换测试计划')).toHaveValue(String(planId))
  await setVersion(page, '0')
  await expect(unbound).toHaveCount(0)
  await expect(latest).toContainText('用例通过 0 / 3')
  await expect(latest).toContainText('受阻 1')
  const critical = button(latest, '关键未测 1')
  await critical.press('Enter')
  const panel = latest.getByRole('group', { name: '关键未测明细' })
  await expect(panel).toBeFocused()
  await expect(panel).toContainText('关键登录')
  await expect(panel).toContainText('库重要程度 P1')
  await page.keyboard.press('Escape')
  await expect(critical).toBeFocused()
  await latest.getByRole('button', { name: /待评审 2 项/ }).click()
  await latest.getByRole('button', { name: /初轮基线/ }).click()
  await expect(button(page, '查看基线 初轮基线')).toHaveAttribute('aria-pressed', 'true')
  await versions(page)
  await button(latest, '失败 1').click()
  await latest.getByRole('button', { name: /RC-10/ }).click()
  await expect(page.locator('.plan-case')).toHaveCount(1)
  const result = page.getByLabel('RC-10 执行结果')
  await expect(result).toHaveValue('4')
  await result.selectOption('1')
  await expect(result).toHaveValue('1')
  await versions(page)
  await expect(latest).toContainText('用例通过 1 / 3')
  await expect(latest).toContainText('失败 0')
  await button(latest, '测试计划 1').click()
  await latest.getByRole('button', { name: /发版冒烟/ }).click()
  await setVersion(page, '')
  await expect(latest).toContainText('暂无关联测试计划')
  await expect(unbound).toContainText('待评审 2 项')
  await expect(unbound).toContainText('用例通过 1 / 3')
  await expect(older).toContainText('空计划 1')
})

test('observer can inspect long paged evidence and live changes without write affordances', async ({ page, baseURL }) => {
  const cases = Array.from({ length: 21 }, (_, i) => ({
    id: i + 1, title: '回归' + 'X'.repeat(100), code: 'QA-' + (i + 1), module: '', result: 0, priority: 0,
  }))
  const data: Workspace = {
    actor: 42, members: [{ id: 42, name: '观察者', role: '观察员', projects: [77] }], issues: [], seen: {},
    projects: [{ id: 77, name: '隔离只读项目', testPlans: [{
      id: 8, rev: 1, name: '长计划' + 'A'.repeat(150), cases, details: {
        targetVersion: 0, owner: 7, state: '进行中', category: '普通测试',
        startDate: '', dueDate: '', actualEnd: '', summary: '',
      },
    }] }],
  }
  const headers = {
    'Access-Control-Allow-Origin': new URL(baseURL!).origin, 'Access-Control-Allow-Credentials': 'true',
  }
  await page.route('**/team/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/auth/status')) return route.fulfill({ headers, json: { member: data.actor } })
    if (path.endsWith('/events')) return route.fulfill({ headers, status: 204 })
    if (path.endsWith('/sync')) return route.fulfill({ headers, json: { type: 'reset', cursor: 'rc', ...data } })
    return route.abort()
  })
  await page.goto('/')
  await versions(page)
  const version = region(page, 'v2.5.0')
  await page.setViewportSize({ width: 320, height: 740 })
  await button(version, '关键未测 21').click()
  const rows = version.locator('.rc-row')
  await expect(rows).toHaveCount(20)
  await button(version, '下一页明细').click()
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText('QA-21')
  await page.evaluate(() => document.fonts.ready)
  expect(await version.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  cases.forEach((item) => { item.result = 1 })
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(version).toContainText('当前已无匹配项')
  await expect(version).toContainText('未评估')
  cases[20].result = 3
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await button(version, '受阻 1').click()
  await rows.click()
  await expect(page.getByLabel('QA-21 执行结果')).toBeDisabled()
  await expect(button(page, '编辑计划')).toHaveCount(0)
})
