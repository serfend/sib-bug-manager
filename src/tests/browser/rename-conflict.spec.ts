import { expect, test, type Page } from '@playwright/test'

async function openSettings(page: Page, rejectFirst?: Promise<void>) {
  const project = { id: 1, name: '客户端' }
  const projects = [project, { id: 2, name: '数据中心' }]
  const admin = { id: 1, name: '小林', role: '项目管理员', projects: [] }
  const writes: object[] = []
  await page.route('**/team/api/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const headers = {
      'Access-Control-Allow-Origin': new URL(page.url()).origin,
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Methods': 'GET, POST',
      'Access-Control-Allow-Headers': 'Content-Type',
    }
    const reply = (json: object, status = 200) => route.fulfill({ status, headers, json })
    if (request.method() === 'OPTIONS' || url.pathname.endsWith('/events'))
      return route.fulfill({ status: 204, headers })
    if (url.pathname.endsWith('/auth/status')) return reply({ member: admin.id })
    if (url.pathname.endsWith('/sync')) {
      const cursor = project.name + projects.length
      const previous = url.searchParams.get('cursor')
      if (previous) return reply({ type: 'delta', cursor, ...(previous !== cursor && { projects }) })
      return reply({ type: 'reset', cursor, actor: admin.id, members: [admin], projects, issues: [], seen: {} })
    }
    if (url.pathname.endsWith('/changes')) {
      const body = request.postDataJSON()
      writes.push(body)
      if (rejectFirst && writes.length === 1) {
        await rejectFirst
        return reply({ message: '项目名称已变更' }, 409)
      }
      if (body.kind === 'rename') project.name = body.name
      else if (body.kind === 'project') projects.push({ id: 3, name: body.name })
      else return route.abort()
      return reply({ result: projects.length })
    }
    return route.abort()
  })
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  await page.goto('/')
  await button('成员与设置').click()
  await button('项目设置').click()
  return {
    project, writes, button,
    name: page.getByRole('textbox', { name: '项目名称' }),
    warning: page.getByRole('dialog').getByRole('alert'),
    save: button('保存'),
    confirm: button('确认最新名称'),
    sync: () => page.evaluate(() => window.dispatchEvent(new Event('focus'))),
  }
}

test('live renames require confirmation of the latest name without replacing the draft', async ({ page }) => {
  const { project, writes, name, warning, save, confirm, sync } = await openSettings(page)
  await name.fill(' 桌面端 ')
  project.name = '移动端'
  await sync()
  await expect(warning).toContainText('移动端')
  await expect(name).toHaveValue(' 桌面端 ')
  await expect(save).toBeDisabled()
  await name.evaluate((input: HTMLInputElement) => input.form!.requestSubmit())
  project.name = '移动应用'
  await sync()
  await expect(warning).toContainText('移动应用')
  await confirm.click()
  await expect(name).toBeFocused()
  await expect(name).toHaveValue(' 桌面端 ')
  expect(writes).toEqual([])
  await name.fill(' 桌面应用 ')
  await name.press('Enter')
  await expect(name).toBeHidden()
  expect(writes).toEqual([{ kind: 'rename', actor: 1, project: 1, name: '桌面应用', baseName: '移动应用' }])
})

test('a 409 blocks retry until sync supplies the new name and the admin accepts it', async ({ page }) => {
  const { project, writes, name, warning, save, confirm, sync } = await openSettings(page, Promise.resolve())
  await name.fill(' 桌面端 ')
  await save.click()
  await expect(warning).toContainText('正在同步')
  await expect(confirm).toHaveCount(0)
  await expect(save).toBeDisabled()
  project.name = '移动端'
  await sync()
  await expect(warning).toContainText('移动端')
  await expect(name).toHaveValue(' 桌面端 ')
  await expect(save).toBeDisabled()
  await confirm.click()
  await expect(warning).toBeHidden()
  await save.click()
  await expect(name).toBeHidden()
  expect(writes).toEqual([
    { kind: 'rename', actor: 1, project: 1, name: '桌面端', baseName: '客户端' },
    { kind: 'rename', actor: 1, project: 1, name: '桌面端', baseName: '移动端' },
  ])
})

test('a late rename conflict cannot close or block a new project form', async ({ page }) => {
  const gate = Promise.withResolvers<void>()
  const { project, writes, name, button, warning, save } = await openSettings(page, gate.promise)
  try {
    await name.fill('桌面端')
    await save.click()
    await expect.poll(() => writes.length).toBe(1)
    await button('关闭窗口').click()
    await button('切换项目').click()
    await button('新建项目').click()
    await name.fill('测试平台')
    project.name = '移动端'
  } finally {
    gate.resolve()
  }
  await expect(button('切换项目')).toHaveText('移动端')
  await expect(warning).toHaveCount(0)
  await expect(name).toHaveValue('测试平台')
  await button('创建项目').click()
  await expect(button('切换项目')).toHaveText('测试平台')
  expect(writes[1]).toEqual({ kind: 'project', actor: 1, project: 1, name: '测试平台' })
})
