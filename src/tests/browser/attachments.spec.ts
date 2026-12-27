import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { api, login } from './account'

const png = {
  name: '结算截图.png',
  mimeType: 'image/png',
  buffer: Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAEklEQVR4nGL5//8/AxiwMMAAAAAA///dzzkqAAAABklEQVQDADZWAwbJXWjnAAAAAElFTkSuQmCC',
    'base64',
  ),
}
const log = {
  name: '网络请求耗时记录'.repeat(5) + '.log',
  mimeType: 'text/plain',
  buffer: Buffer.from('连接超时\r\n'),
}
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const picker = (page: Page) => page.locator('input[type=file][aria-label=选择附件]')

async function draft(page: Page, title: string) {
  await login(page)
  await page.goto('/')
  await button(page, '新建缺陷').click()
  await page.getByPlaceholder('简要描述遇到的问题').fill(title)
}
async function transfer(page: Page, kind: 'paste' | 'drop', name: string, dropTarget = '添加附件') {
  const target = kind === 'paste' ? page.getByPlaceholder('添加评论…') : button(page, dropTarget)
  await target.evaluate(
    (node, args) => {
      const data = new DataTransfer()
      const bytes = Uint8Array.from(atob(args.content), (s) => s.charCodeAt(0))
      data.items.add(new File([bytes], args.name, { type: 'image/png' }))
      const init = { bubbles: true, cancelable: true }
      node.dispatchEvent(
        args.kind === 'paste'
          ? new ClipboardEvent('paste', { ...init, clipboardData: data })
          : new DragEvent('drop', { ...init, dataTransfer: data }),
      )
    },
    { name, kind, content: png.buffer.toString('base64') },
  )
}

test('current output keeps its kind on retry, preview, download and detail drop', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 780 })
  await draft(page, '电流输出波形异常')
  const wave = { ...png, name: '波形.png' }
  const row = page.getByRole('group', { name: '电流输出图：波形.png' })
  const kinds: (string | undefined)[] = []
  await page.route('**/api/issues/*/attachments', (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    kinds.push(route.request().headers()['x-sib-attachment-kind'])
    if (kinds.length === 2) return route.fulfill({ status: 503, json: { message: '暂时离线' } })
    return route.continue()
  })
  await page.getByLabel('选择电流输出图').setInputFiles(log)
  await expect(page.getByRole('alert')).toContainText('电流输出图仅支持')
  await picker(page).setInputFiles(wave)
  const choosing = page.waitForEvent('filechooser')
  await button(page, '添加电流输出图').click()
  await (await choosing).setFiles(wave)
  await expect(row).toContainText('待上传')
  await button(page, '创建缺陷').click()
  await expect(row.getByRole('alert')).toContainText('暂时离线')
  await button(page, '重试上传').click()
  await expect(row.getByRole('button', { name: '预览 波形.png' })).toBeVisible()
  expect(kinds).toEqual([undefined, 'current-output', 'current-output'])
  await transfer(page, 'drop', '追加.png', '添加电流输出图')
  await expect(button(page, '下载 追加.png')).toBeVisible()
  await page.reload()
  await expect(page.getByRole('group', { name: '电流输出图：追加.png' })).toBeVisible()
  await expect(row.locator('img')).toHaveCSS('object-fit', 'contain')
  await row.getByRole('button', { name: '预览 波形.png' }).click()
  const preview = page.getByRole('dialog', { name: '图片预览' })
  await expect(preview).toContainText('电流输出图')
  await expect(preview.getByRole('img')).toHaveJSProperty('naturalWidth', 3)
  const download = page.waitForEvent('download')
  await button(page, '下载图片').click()
  expect(await readFile(await (await download).path())).toEqual(wave.buffer)
  await button(page, '关闭预览').click()
  await row.getByRole('button', { name: '删除 波形.png' }).click()
  await expect(page.getByRole('dialog', { name: '删除电流输出图' })).toBeVisible()
  await button(page, '确认删除').click()
  await expect(row).toHaveCount(0)
  await expect(button(page, '预览 波形.png')).toBeVisible()
  expect(await page.locator('.drawer .dialog-body').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
})

test('new issue stages evidence, previews images and downloads exact bytes on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 })
  await draft(page, '移动端证据附件')
  await picker(page).setInputFiles([png, log, { ...log, name: '移除.txt' }])
  await button(page, '移除 移除.txt').click()
  await expect(page.locator('.evidence-row')).toHaveCount(2)
  await button(page, '创建缺陷').click()
  await expect(page.locator('.issue-title')).toHaveText('移动端证据附件')
  await expect(button(page, '下载 ' + log.name)).toBeVisible()
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    expect(await page.locator('.drawer .dialog-body').evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(
      0,
    )
  }
  await button(page, '预览 ' + png.name).click()
  const preview = page.getByRole('dialog', { name: '图片预览' })
  await expect(preview.getByRole('img')).toHaveJSProperty('naturalWidth', 3)
  await page.keyboard.press('Escape')
  await expect(preview).toBeHidden()
  await expect(page.locator('.issue-title')).toBeVisible()
  for (const file of [png, log]) {
    const ready = page.waitForEvent('download')
    await button(page, '下载 ' + file.name).click()
    const download = await ready
    expect(download.suggestedFilename()).toBe(file.name)
    expect(await readFile(await download.path())).toEqual(file.buffer)
  }
  await page.reload()
  await expect(page.locator('.evidence-row')).toHaveCount(2)
  await expect(page.locator('.activity').first()).toContainText('上传了附件')
})

test('drop, paste, permission-aware deletion and activity sync across members', async ({ page, browser }) => {
  await draft(page, '附件协作与评论')
  await button(page, '创建缺陷').click()
  await expect(button(page, '添加附件')).toBeEnabled()
  const peer = await browser.newPage()
  try {
    await login(peer, 'chen')
    await peer.goto(page.url())
    await expect(button(peer, '添加附件')).toBeEnabled()
    await page.getByPlaceholder('添加评论…').fill('保留这段评论草稿')
    await transfer(page, 'paste', '粘贴.png')
    await expect(button(peer, '预览 粘贴.png')).toBeVisible()
    await expect(button(peer, '删除 粘贴.png')).toHaveCount(0)
    await transfer(peer, 'drop', '拖拽.png')
    await expect(button(page, '预览 拖拽.png')).toBeVisible()
    await button(page, '预览 粘贴.png').click()
    await button(page, '下一张').click()
    await expect(page.getByRole('img', { name: '拖拽.png' })).toBeVisible()
    await button(page, '关闭预览').click()
    await button(peer, '删除 拖拽.png').click()
    await button(peer, '取消').click()
    await expect(button(page, '下载 拖拽.png')).toBeVisible()
    await button(peer, '删除 拖拽.png').click()
    await button(peer, '确认删除').click()
    await expect(button(page, '下载 拖拽.png')).toHaveCount(0)
    await expect(page.locator('.activity').first()).toContainText('删除了附件「拖拽.png」')
    await expect(page.getByPlaceholder('添加评论…')).toHaveValue('保留这段评论草稿')
  } finally {
    await peer.close()
  }
})

test('partial failure retries just the failed file without creating another issue', async ({ page }) => {
  const title = '重试上传保留已创建缺陷'
  await draft(page, title)
  const { member } = await (await page.request.get(api + 'auth/status')).json()
  let posts = 0
  await page.route('**/api/issues/*/attachments', async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    expect(route.request().headers()['x-sib-actor']).toBe(String(member))
    if (++posts === 2) return route.fulfill({ status: 503, json: { message: '上传暂不可用' } })
    return route.continue()
  })
  await picker(page).setInputFiles([png, log])
  await button(page, '创建缺陷').click()
  await expect(page.getByRole('alert')).toContainText('上传暂不可用')
  await expect(page.locator('.evidence-row')).toHaveCount(1)
  await button(page, '重试上传').click()
  await expect(page.locator('.issue-title')).toHaveText(title)
  await expect(page.locator('.evidence-row')).toHaveCount(2)
  expect(posts).toBe(3)
  const workspace = await (await page.request.get(api + 'workspace')).json()
  expect(workspace.issues.filter((item: { title: string }) => item.title === title)).toHaveLength(1)
  await picker(page).setInputFiles({ ...log, name: '不允许.svg' })
  await expect(page.getByRole('alert')).toContainText('仅支持')
  await picker(page).setInputFiles({ ...log, name: '伪装.txt', buffer: Buffer.from('<html>') })
  await expect(page.getByRole('alert')).toContainText('不支持 HTML')
  await button(page, '移除 伪装.txt').click()
  await expect(page.locator('.evidence-row')).toHaveCount(2)
})

test('a concurrent attachment does not invalidate an edit or disappear when the edit is saved', async ({
  page,
}) => {
  await draft(page, '编辑时补充附件')
  await button(page, '创建缺陷').click()
  await button(page, '编辑缺陷').click()
  await page.getByPlaceholder('简要描述遇到的问题').fill('保留草稿与附件')
  const id = new URL(page.url()).hash.slice(1)
  const response = await page.request.post(api + 'issues/' + id + '/attachments', {
    headers: {
      'X-Sib-Filename': encodeURIComponent(png.name),
      'Content-Type': 'application/octet-stream',
    },
    data: png.buffer,
  })
  expect(response.status()).toBe(201)
  await button(page, '保存修改').click()
  await expect(page.locator('.issue-title')).toHaveText('保留草稿与附件')
  await expect(button(page, '预览 ' + png.name)).toBeVisible()
  await expect(page.locator('.activity').nth(1)).toContainText('上传了附件')
})
