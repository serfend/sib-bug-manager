import { expect, test, type Page } from '@playwright/test'
import { api, login, password } from './account'

// A non-square image with distinct landmarks makes crop changes observable.
async function picture(page: Page) {
  const data = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 640
    canvas.height = 480
    const ctx = canvas.getContext('2d')!
    const sky = ctx.createLinearGradient(0, 0, 0, 310)
    sky.addColorStop(0, '#258cc7')
    sky.addColorStop(.55, '#97e5ed')
    sky.addColorStop(1, '#ffe4ae')
    ctx.fillStyle = sky
    ctx.fillRect(0, 0, 640, 480)
    ctx.fillStyle = '#fff4bc'
    ctx.arc(385, 158, 53, 0, Math.PI * 2)
    ctx.fill()
    for (const [color, path] of [
      ['#6095b2', 'M0 280L154 190L260 320L490 170L640 300V480H0Z'],
      ['#24618b', 'M0 365L278 116L480 347L640 255V480H0Z'],
      ['#fbfaff', 'M178 206L278 116L356 206L307 183L280 210L259 172Z'],
      ['#218889', 'M0 270Q170 247 300 317L640 260V480H0Z'],
      ['#105668', 'M0 385L340 330L640 270V480H0Z'],
      ['#72d7c8', 'M345 330Q135 380 313 395Q490 416 187 480H430Q509 399 334 379Q210 360 345 330'],
    ]) {
      ctx.fillStyle = color
      ctx.fill(new Path2D(path))
    }
    return canvas.toDataURL('image/png').split(',')[1]
  })
  return { name: 'mountains.png', mimeType: 'image/png', buffer: Buffer.from(data, 'base64') }
}

test('members crop their own avatar and admins can replace it without losing an open profile draft', async ({ page, browser }, info) => {
  await login(page)
  const peer = await browser.newPage({ viewport: { width: 1350, height: 850 } })
  try {
    const grant = await page.request.post(api + 'admin/invites', { data: { role: '测试工程师', project: 1 } })
    const join = await peer.request.post(api + 'auth/register', {
      data: { name: '顾云舒', login: 'gu.yunshu', password, code: (await grant.json()).code },
    })
    const { member: id } = await join.json()
    await peer.request.post(api + 'auth/profile', { data: { actor: id, id, rev: 0, fields: {
      department: '质量保障部', position: '测试工程师', email: 'yunshu.gu@example.com', phone: '010-5550 8721',
      bio: '负责客户端功能测试与发布验收，关注用户体验和版本质量。',
    } } })
    await peer.goto('/team#profile')
    const change = peer.getByRole('button', { name: '修改头像' })
    const dialog = peer.getByRole('dialog', { name: '修改头像' })
    const upload = dialog.getByLabel('上传头像')
    const save = dialog.getByRole('button', { name: '保存头像' })
    const file = await picture(peer)
    await change.click()
    await expect(save).toBeDisabled()
    await upload.setInputFiles({ ...file, buffer: Buffer.from('invalid') })
    await expect(dialog.getByRole('alert')).toContainText('无法读取图片')
    await upload.setInputFiles(file)
    const preview = dialog.locator('canvas')
    await expect(preview).toBeVisible()
    const pixels = () => preview.evaluate((canvas) => canvas.toDataURL())
    const before = await pixels()
    await dialog.getByRole('button', { name: '放大头像' }).click()
    const zoomed = await pixels()
    expect(zoomed).not.toBe(before)
    const box = (await preview.boundingBox())!
    await peer.mouse.move(box.x + 135, box.y + 130)
    await peer.mouse.down()
    await peer.mouse.move(box.x + 119, box.y + 143)
    await peer.mouse.up()
    expect(await pixels()).not.toBe(zoomed)
    await dialog.screenshot({ path: info.outputPath('crop.png'), animations: 'disabled' })
    await save.click()
    await expect(change.locator('img')).toHaveJSProperty('naturalWidth', 144)
    const src = await change.locator('img').getAttribute('src')
    await expect(peer.locator('.account-home img')).toHaveAttribute('src', src!)
    await peer.getByRole('button', { name: '业务', exact: true }).click()
    await peer.locator('.profile-projects button').first().click()
    await expect(peer.locator('.group .self-avatar img')).toHaveJSProperty('naturalWidth', 144)
    await peer.locator('.group .self-avatar').click()
    await peer.reload()
    await peer.getByRole('button', { name: '用户资料' }).click()
    await expect(change.locator('img')).toHaveJSProperty('naturalWidth', 144)
    await expect(peer.getByText('质量保障部')).toBeVisible()
    await peer.mouse.move(0, 0)
    await peer.screenshot({ path: info.outputPath('personal.png'), animations: 'disabled' })

    await page.goto('/team')
    await page.getByRole('button', { name: '业务管理', exact: true }).click()
    await page.getByRole('button', { name: '用户管理', exact: true }).click()
    await page.getByRole('button', { name: '查看用户 顾云舒' }).click()
    const detail = page.getByRole('dialog', { name: '用户详情' })
    await detail.getByRole('tab', { name: '用户资料' }).click()
    await expect(detail.locator('img.avatar')).toHaveJSProperty('naturalWidth', 144)
    await expect(detail.getByText('质量保障部')).toBeVisible()
    await detail.screenshot({ path: info.outputPath('details.png'), animations: 'disabled' })
    await detail.getByRole('button', { name: '编辑资料' }).click()
    const editor = page.getByRole('dialog', { name: '编辑用户资料' })
    await editor.getByLabel('职位').fill('测试主管')
    await editor.getByRole('button', { name: '更换头像' }).click()
    const adminCrop = page.getByRole('dialog', { name: '修改头像' })
    await adminCrop.getByLabel('上传头像').setInputFiles(file)
    await adminCrop.getByRole('button', { name: '保存头像' }).click()
    await expect(adminCrop).toHaveCount(0)
    await expect(editor.getByLabel('职位')).toHaveValue('测试主管')
    await expect(change.locator('img')).not.toHaveAttribute('src', src!)
    await peer.setViewportSize({ width: 320, height: 720 })
    await change.click()
    await dialog.screenshot({ path: info.outputPath('avatar-mobile.png'), animations: 'disabled' })
    await dialog.getByRole('button', { name: '恢复默认头像' }).click()
    await expect(dialog.locator('.avatar')).toHaveText('顾')
    expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
    await save.click()
    await expect(change.locator('.avatar')).toHaveText('顾')
    await expect(editor.locator('.avatar')).toHaveText('顾')
  } finally {
    await peer.close()
  }
})
