import { expect, test, type Page } from '@playwright/test'
import type { Workspace } from '../../shared/workspace-types'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const projectName = (page: Page) => page.getByRole('textbox', { name: '项目名称' })

async function start(page: Page, { role = '项目管理员', delay }: { role?: string; delay?: Promise<void> } = {}) {
  const data: Workspace = {
    actor: 1,
    members: [{ id: 1, name: '小林', role, projects: [1, 2] }],
    projects: [
      { id: 1, name: '客户端' },
      { id: 2, name: '数据中心' },
    ],
    issues: [],
    seen: {},
  }
  const writes: object[] = []
  await page.route('**/team/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/auth/status')) return route.fulfill({ json: { member: data.actor } })
    if (path.endsWith('/events')) return route.fulfill({ status: 204 })
    if (path.endsWith('/sync')) return route.fulfill({ json: { type: 'reset', cursor: 'projects', ...data } })
    if (path.endsWith('/changes')) {
      const body = route.request().postDataJSON()
      writes.push(body)
      await delay
      if (body.kind === 'project') data.projects.push({ id: data.projects.length + 1, name: body.name })
      else if (body.kind === 'rename') data.projects.find((p) => p.id === body.project)!.name = body.name
      else return route.abort()
      return route.fulfill({ json: { result: data.projects.length } })
    }
    return route.abort()
  })
  await page.goto('/')
  await expect(button(page, '切换项目')).toHaveText('客户端')
  return writes
}

async function openCreate(page: Page) {
  await button(page, '切换项目').click()
  await button(page, '新建项目').click()
  await expect(projectName(page)).toBeFocused()
}

test('workflow preview, comparison and selection preserve the project draft', async ({ page }, info) => {
  const writes = await start(page)
  await openCreate(page)
  const dialog = page.getByRole('dialog')
  const flow = dialog.getByLabel('缺陷工作流', { exact: true })
  const profile = dialog.getByLabel('缺陷表单', { exact: true })
  const parent = dialog.getByRole('combobox', { name: '上级项目' })
  const compare = button(page, '对比工作流')
  const path = dialog.getByRole('list', { name: '典型流程' }).getByRole('listitem')
  const rules = dialog.locator('.workflow-rules')
  const screenshot = (name: string) => dialog.screenshot({ path: info.outputPath(name + '.png'), animations: 'disabled' })
  await projectName(page).fill('GS1 故障总表')
  await expect(flow).toHaveValue('legacy')
  await expect(path).toHaveText(['待处理', '处理中', '待验证', '已关闭'])
  await expect(dialog).toContainText('装配偏差')
  await page.evaluate(() => document.fonts.ready)
  await screenshot('standard')
  await rules.locator('summary').click()
  await expect(rules.locator('dt')).toHaveCount(5)
  await expect(rules.locator('dt').last()).toHaveText('挂起')
  await expect(rules).toContainText('至少提交一版验证方案')
  await flow.selectOption('kanban')
  await expect(path).toHaveText(['新提交', '处理中', '已修复', '已发布'])
  await expect(dialog).toContainText('现场连接中断')
  await expect(rules.locator('dt')).toHaveCount(7)
  await expect(rules).not.toContainText('关闭')
  await rules.locator('summary').click()
  for (const [value, example] of [['scrum', '应用闪退'], ['waterfall', '结构干涉'], ['hybrid', '偶发重启']]) {
    await flow.selectOption(value)
    await expect(path).toHaveText(['新提交', '处理中', '已修复', '已发布', '关闭'])
    await expect(dialog).toContainText(example)
    await expect(rules.locator('summary')).toContainText('32 条流转 · 验收态：关闭')
  }
  await screenshot('hybrid')
  await compare.click()
  await expect(dialog.locator('.workflow-choice')).toHaveCount(5)
  await expect(dialog.getByRole('button', { pressed: true })).toContainText('混合')
  await screenshot('comparison')
  await button(page, '返回预览').click()
  await expect(flow).toHaveValue('hybrid')
  await parent.selectOption('2')
  await profile.selectOption('gsx')
  await page.setViewportSize({ width: 390, height: 844 })
  await screenshot('mobile')
  await compare.click()
  await expect(dialog.getByRole('button', { name: /Kanban/ })).toBeVisible()
  await page.setViewportSize({ width: 320, height: 700 })
  const overflow = () => dialog.locator('.dialog-body').evaluate((el) => el.scrollWidth - el.clientWidth)
  expect(await overflow()).toBe(0)
  await dialog.getByRole('button', { name: /Kanban/ }).press('Enter')
  await expect(compare).toBeFocused()
  await expect(flow).toHaveValue('kanban')
  await expect(profile).toHaveValue('gsx')
  await expect(parent).toHaveValue('2')
  await expect(projectName(page)).toHaveValue('GS1 故障总表')
  await rules.locator('summary').click()
  await expect(rules.locator('dt').last()).toBeVisible()
  expect(await overflow()).toBe(0)
  expect(writes).toEqual([])
  await button(page, '创建子项目').click()
  await expect(dialog).toBeHidden()
  expect(writes).toMatchObject([{ name: 'GS1 故障总表', parentId: 2, workflow: 'kanban', defectProfile: 'gsx' }])
})

test('Enter and the footer validate and submit trimmed project names', async ({ page }) => {
  const writes = await start(page)
  const name = projectName(page)
  const error = page.getByRole('dialog').getByRole('alert')
  await button(page, '成员与设置').click()
  await button(page, '项目设置').click()
  await name.fill('  客户端 ')
  await name.press('Enter')
  await expect(error).toHaveText('项目名称未修改')
  await name.fill(' 数据中心 ')
  await button(page, '保存').click()
  await expect(error).toHaveText('项目名称已存在')
  await expect(name).toBeFocused()
  await name.fill(' 桌面端 ')
  await expect(error).toBeHidden()
  await name.press('Enter')
  await expect(name).toBeHidden()
  await expect(button(page, '切换项目')).toHaveText('桌面端')

  await openCreate(page)
  await name.fill('   ')
  await button(page, '创建项目').click()
  await expect(error).toHaveText('请输入项目名称')
  await name.fill(' 桌面端 ')
  await name.press('Enter')
  await expect(error).toHaveText('项目名称已存在')
  await name.fill(' 移动端 ')
  await name.press('Enter')
  await expect(name).toBeHidden()
  await expect(button(page, '切换项目')).toHaveText('移动端')
  expect(writes).toEqual([
    { kind: 'rename', actor: 1, project: 1, name: '桌面端', baseName: '客户端' },
    { kind: 'project', actor: 1, project: 1, name: '移动端' },
  ])
})

test('a failed save keeps the name and allows a retry', async ({ page }) => {
  const writes = await start(page)
  await page.route(
    '**/team/api/changes',
    (route) => route.fulfill({ status: 503, json: { message: '暂时无法保存' } }),
    { times: 1 },
  )
  await openCreate(page)
  const name = projectName(page)
  await name.fill('测试平台')
  await button(page, '创建项目').click()
  await expect(page.locator('.toast')).toHaveText('暂时无法保存')
  await expect(name).toHaveValue('测试平台')
  await expect(name).toBeEditable()
  await expect(name).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(button(page, '切换项目')).toHaveText('测试平台')
  expect(writes).toHaveLength(1)
})

test('a slow create submits once and cannot dismiss a later issue draft or switch projects', async ({ page }) => {
  const gate = Promise.withResolvers<void>()
  const writes = await start(page, { delay: gate.promise })
  await openCreate(page)
  const name = projectName(page)
  const submit = button(page, '创建项目')
  const draft = page.getByPlaceholder('简要描述遇到的问题')
  try {
    await name.fill('后台创建')
    await submit.dblclick()
    await expect(name).toBeDisabled()
    await expect(submit).toBeDisabled()
    await name.evaluate((input: HTMLInputElement) => input.form!.requestSubmit())
    await expect.poll(() => writes.length).toBe(1)
    await page.keyboard.press('Escape')
    await expect(name).toBeHidden()
    await button(page, '新建缺陷').click()
    await draft.fill('保留这份草稿')
  } finally {
    gate.resolve()
  }
  await expect(page.locator('.toast')).toHaveText('已创建项目')
  await expect(draft).toHaveValue('保留这份草稿')
  await expect(button(page, '切换项目')).toHaveText('客户端')
  expect(writes).toHaveLength(1)
})

test('closing a pending rename leaves a reopened settings form alone', async ({ page }) => {
  const gate = Promise.withResolvers<void>()
  await start(page, { delay: gate.promise })
  const name = projectName(page)
  try {
    await button(page, '成员与设置').click()
    await button(page, '项目设置').click()
    await name.fill('修改后的名称')
    await button(page, '保存').click()
    await expect(name).toBeDisabled()
    await page.locator('.backdrop').click({ position: { x: 4, y: 4 } })
    await expect(name).toBeHidden()
    await button(page, '项目设置').click()
    await name.fill('下一次编辑')
  } finally {
    gate.resolve()
  }
  await expect(page.locator('.toast')).toHaveText('已更新项目名称')
  await expect(button(page, '切换项目')).toHaveText('修改后的名称')
  await expect(name).toHaveValue('下一次编辑')
  await button(page, '关闭').click()
  await expect(name).toBeHidden()
})

test('a non-admin can only inspect project settings', async ({ page }) => {
  const writes = await start(page, { role: '开发工程师' })
  await button(page, '切换项目').click()
  await expect(button(page, '新建项目')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await button(page, '成员与设置').click()
  await button(page, '项目信息').click()
  await expect(projectName(page)).toBeDisabled()
  await expect(page.getByLabel('缺陷工作流')).toBeDisabled()
  await expect(button(page, '对比工作流')).toHaveCount(0)
  await expect(page.getByRole('dialog')).toContainText('适用故障')
  await expect(button(page, '保存')).toHaveCount(0)
  await projectName(page).evaluate((input: HTMLInputElement) => input.form!.requestSubmit())
  await expect(projectName(page)).toHaveValue('客户端')
  await expect(page.getByRole('dialog').getByRole('alert')).toHaveCount(0)
  expect(writes).toEqual([])
})
