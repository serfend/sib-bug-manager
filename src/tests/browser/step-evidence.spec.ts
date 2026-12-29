import { expect, test, type Page } from '@playwright/test'
import { api, login } from './account'

async function prepare(page: Page) {
  const actor = await login(page)
  const change = async (data: object) => {
    const res = await page.request.post(api + 'changes', { data })
    expect(res.ok()).toBeTruthy()
    return (await res.json()).result as number
  }
  const name = '步骤证据' + Date.now().toString(36)
  const project = await change({ kind: 'project', name })
  const save = (data: object) => change({ kind: 'testPlan', project, ...data })
  const id = await save({ kind: 'testLibrary', action: 'save', fields: {
    code: 'EVID-17', title: '执行证据留存', module: '登录', caseType: '功能测试', importance: 1, automated: false,
    precondition: '', notes: '', maintainer: actor, steps: [{ description: '提交', expected: '成功' }],
  } })
  const planId = await save({ action: 'create', name: '脱敏验证' })
  await save({ kind: 'testLibrary', action: 'plan', planId, rev: 1, items: [{ id, version: 1 }] })
  const run = (data: object) => save({ action: 'execute', planId, caseId: 1, ...data })
  await run({ rev: 2, result: 4, stepResults: [{ result: 4, actual: '超时' }] })
  await run({ rev: 3, result: 0 })
  await run({ rev: 4, result: 1 })
  await page.goto('/')
  await page.getByRole('button', { name: '全局搜索', exact: true }).click()
  const input = page.getByRole('dialog').locator('input').first()
  await input.fill(name + ' EVID-17')
  await expect(page.getByRole('dialog')).toContainText('执行证据留存')
  await input.press('Enter')
  await expect(page.locator('.plan-case')).toContainText('执行证据留存')
  return { project, planId }
}

test('step evidence is redacted locally, scoped across reset and copied only by explicit selection', async ({ page }) => {
  const { project, planId } = await prepare(page)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const uploads: Buffer[] = []
  await page.route('**/api/step-evidence/**', (route) => {
    if (route.request().method() === 'POST') {
      expect(route.request().headers()['x-sib-filename']).toBeUndefined()
      uploads.push(route.request().postDataBuffer()!)
      if (uploads.length === 1) return route.abort()
    }
    return route.continue()
  })
  await button('执行历史 EVID-17').click()
  await expect(button('第 2 条记录的执行附件')).toHaveCount(0)
  const open = button('第 1 条记录的执行附件')
  await open.click()
  const picker = page.getByLabel('选择截图或日志')
  const confirm = page.getByLabel('已核对脱敏内容，可向项目成员公开')
  await page.getByLabel('附件归属').selectOption('1')
  await expect(button('添加截图或日志')).toBeEnabled()
  await picker.setInputFiles({ name: 'original.log', mimeType: 'text/plain',
    buffer: Buffer.from('timeout\nAuthorization: Bearer test-value\nabc@example.org') })
  await expect(button('上传脱敏附件')).toBeDisabled()
  await expect(confirm).toBeDisabled()
  expect(uploads).toHaveLength(0)
  await button('遮盖敏感值').click()
  await confirm.check()
  await page.screenshot({ path: test.info().outputPath('step-log.png'), animations: 'disabled' })
  await button('上传脱敏附件').click()
  await expect(button('重试上传')).toBeEnabled()
  await expect(page.getByLabel('编辑日志')).not.toHaveValue(/test-value|abc@/)
  await button('重试上传').click()
  const log = page.locator('.step-file').filter({ hasText: '.log' })
  await expect(log).toContainText('第1轮-步骤1')
  expect(uploads[0].toString()).toMatch(/timeout/)
  expect(uploads[0].toString()).not.toMatch(/test-value|abc@/)
  expect(uploads[1]).toEqual(uploads[0])
  await log.getByRole('button', { name: /^预览/ }).click()
  await expect(page.locator('.step-preview pre')).toHaveText(uploads[1].toString())
  await page.keyboard.press('Escape')
  const downloading = page.waitForEvent('download')
  await log.getByRole('button', { name: /^下载/ }).click()
  expect((await downloading).suggestedFilename()).toMatch(/^第1轮-步骤1-.*\.log$/)

  const original = Buffer.from(await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 80
    canvas.height = 40
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, 80, 40)
    return canvas.toDataURL().split(',')[1]
  }), 'base64')
  await page.setViewportSize({ width: 360, height: 780 })
  await page.getByLabel('附件归属').selectOption('0')
  await picker.setInputFiles({ name: 'original.png', mimeType: 'image/png', buffer: original })
  const canvas = page.locator('.step-shot canvas')
  await expect(canvas).toBeVisible()
  await expect(confirm).toBeDisabled()
  await expect.poll(() => page.locator('.step-files').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  const box = (await canvas.boundingBox())!
  await page.mouse.move(box.x + 2, box.y + 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.up()
  await confirm.check()
  await page.screenshot({ path: test.info().outputPath('step-image.png'), animations: 'disabled' })
  await button('上传脱敏附件').click()
  const shot = page.locator('.step-file').filter({ hasText: '.png' })
  await expect(shot).toContainText('第1轮-整体')
  expect(uploads[2]).not.toEqual(original)
  await shot.getByRole('button', { name: /^预览/ }).click()
  expect(await page.locator('.step-preview img').evaluate(async (img: HTMLImageElement) => {
    await img.decode()
    const ctx = document.createElement('canvas').getContext('2d')!
    ctx.drawImage(img, 0, 0)
    return [ctx.getImageData(10, 10, 1, 1).data[0], ctx.getImageData(70, 30, 1, 1).data[0]]
  })).toEqual([21, 255])
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(open).toBeFocused()
  await button('第 3 条记录的执行附件').click()
  await expect(page.locator('.step-files')).toContainText('本轮 0 / 10')
  await page.keyboard.press('Escape')
  await open.click()
  page.once('dialog', (dialog) => dialog.accept())
  await shot.getByRole('button', { name: /^删除/ }).click()
  await expect(button('添加截图或日志')).toBeEnabled()
  await expect(shot).toHaveCount(0)
  await expect(log).toHaveCount(1)
  await picker.setInputFiles({ name: 'other.txt', mimeType: 'text/plain', buffer: Buffer.from('保留在执行记录的原文') })
  await expect(confirm).toBeDisabled()
  await page.getByLabel('编辑日志').fill('仅执行记录')
  await confirm.check()
  await button('上传脱敏附件').click()
  await expect(log).toHaveCount(2)
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1280, height: 900 })
  await button('为第 1 条记录新建缺陷').click()
  const checkbox = page.getByRole('checkbox', { name: /^加入缺陷 第1轮-步骤1-.*\.log$/ })
  await expect(page.getByRole('checkbox', { name: /^加入缺陷 / })).toHaveCount(2)
  await expect(checkbox).not.toBeChecked()
  await checkbox.check()
  const title = '失败证据 ' + project
  await page.getByLabel('缺陷标题', { exact: true }).fill(title)
  const copies: Buffer[] = []
  await page.route('**/api/issues/*/attachments', (route) => {
    if (route.request().method() === 'POST') {
      copies.push(route.request().postDataBuffer()!)
      if (copies.length === 1) return route.abort()
    }
    return route.continue()
  })
  await button('创建缺陷').click()
  await expect(page.locator('.evidence-row')).toHaveCount(1)
  await button('重试上传').click()
  await expect(page.locator('.issue-title')).toHaveText(title)
  expect(copies).toEqual([uploads[0], uploads[0]])
  const snapshot = await (await page.request.get(api + 'workspace')).json()
  const issues = snapshot.issues.filter((issue: { project: number }) => issue.project === project)
  expect(issues).toHaveLength(1)
  expect(issues[0].testLink).toEqual({ planId, caseId: 1, run: 1 })
  const attachments = await (await page.request.get(api + 'issues/' + issues[0].id + '/attachments')).json()
  expect(attachments.attachments).toHaveLength(1)
  expect(attachments.attachments[0].name).toMatch(/\.log$/)
})
