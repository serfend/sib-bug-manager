import { expect, test, type Page } from '@playwright/test'
import { join } from 'node:path'
import { api, login } from './account'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

test('moments: cover preference, member filter, pagination and retry', async ({ page, browser }) => {
  const peer = await browser.newPage()
  const prefix = '周记-' + Date.now() + '-'
  const actor = await login(peer, 'chen')
  const ids: number[] = []
  try {
    await login(page)
    for (let i = 0; i < 16; i++) {
      const response = await peer.request.post(api + 'moments', { data: {
        actor, text: prefix + i, visibility: 'team',
      } })
      expect(response.ok()).toBeTruthy()
      ids.push((await response.json()).id)
    }
    await page.goto('/#moments')
    const posts = page.getByRole('article').filter({ hasText: prefix })
    await expect(posts).toHaveCount(15)
    await button(page, '加载更多').click()
    await expect(posts).toHaveCount(16)
    await expect(posts.last()).toContainText(prefix + '0')
    await button(page, '全部成员').click()
    await page.getByLabel('搜索成员', { exact: true }).fill('陈良')
    await page.getByRole('dialog').getByRole('button', { name: '陈良' }).click()
    await expect(page.locator('.moment-filter')).toContainText('陈良')
    await page.getByLabel('搜索动态').fill(prefix + '12')
    await expect(posts).toHaveCount(1)
    await button(page, '清除成员筛选').click()
    await expect(posts).toHaveCount(15)
    await button(page, '更换封面').click()
    await button(page, '山林').click()
    const cover = page.locator('.moment-cover > img')
    await expect(cover).toHaveAttribute('src', /lake/)
    await page.route('**/api/moments', route => route.abort(), { times: 1 })
    await page.reload()
    await expect(cover).toHaveAttribute('src', /lake/)
    await button(page, '重试').click()
    await expect(posts).toHaveCount(15)
  } finally {
    for (const id of ids) await peer.request.delete(api + 'moments/' + id, {
      headers: { 'X-Sib-Actor': String(actor) },
    })
    await peer.close()
  }
})

test('moments: private photo draft, team interaction and revocation across accounts', async ({ page, browser }) => {
  const other = await browser.newPage({ viewport: { width: 375, height: 812 } })
  try {
    await login(page)
    await login(other, 'chen')
    await page.goto('/')
    await button(page, '朋友圈').click()
    await expect(page).toHaveURL(/#moments$/)
    const text = '周末的海岸 ' + Date.now()
    await button(page, '发布动态').click()
    await page.getByLabel('动态内容').fill(text)
    await button(page, '谁可以看').click()
    await button(page, '仅自己可见').click()
    await page.getByLabel('选择图片').setInputFiles(
      ['beach', 'lake'].map(name => join(import.meta.dirname, '../../web/client/features/moments', name + '.webp')))
    await button(page, '后移图片 1').click()
    await button(page, '存草稿').click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.reload()
    await button(page, '发布动态').click()
    await expect(page.getByLabel('动态内容')).toHaveValue(text)
    await expect(button(page, '谁可以看')).toContainText('仅自己可见')
    await button(page, '发布').click()
    const post = page.getByRole('article').filter({ hasText: text })
    await expect(post).toBeVisible()
    const id = await post.getAttribute('data-post-id')
    const image = api + 'moments/' + id + '/images/0'
    expect((await other.request.get(image)).status()).toBe(404)
    await post.getByRole('button', { name: '更多操作' }).click()
    await page.getByRole('button', { name: '团队可见' }).click()
    await expect(post).toContainText('团队可见')
    await other.goto('/#moments')
    await expect(other.getByText(text, { exact: true })).toBeVisible()
    await button(other, '预览图片 1').first().click()
    await expect(other.locator('dialog img')).toHaveJSProperty('naturalWidth', 1800)
    await other.keyboard.press('ArrowRight')
    await expect(other.locator('dialog img')).toHaveAttribute('alt', '动态图片 2')
    await other.keyboard.press('Escape')
    await button(other, '点赞').first().click()
    await expect(button(other, '取消点赞').first()).toBeVisible()
    await button(other, '评论').first().click()
    await other.getByRole('textbox', { name: '评论' }).fill('风景真好')
    await button(other, '发送评论').click()
    await expect(other.locator('.moment-comment').first()).toContainText('风景真好')
    await button(other, '我参与的').click()
    await expect(other.getByRole('article').first()).toContainText(text)
    // The author's inbox updates without navigation or a manual refresh.
    await expect(page.locator('.moment-connections .moment-badge')).toHaveText('2')
    await page.locator('.moment-notice').filter({ hasText: '风景真好' }).first().click()
    const dialog = page.getByRole('dialog', { name: '动态详情' })
    await dialog.getByRole('button', { name: '回复 陈良' }).click()
    await dialog.getByRole('textbox', { name: '评论' }).fill('下次一起')
    await dialog.getByRole('button', { name: '发送评论' }).click()
    await expect(dialog.locator('.moment-comment').last()).toContainText('下次一起')
    await dialog.getByRole('button', { name: '关闭', exact: true }).click()
    await expect(page.locator('.moment-connections .moment-badge')).toHaveText('1')
    await button(page, '全部已读').click()
    await expect(page.locator('.moment-connections .moment-badge')).toHaveCount(0)
    await page.getByLabel('搜索动态').fill('不存在' + text)
    await expect(page.getByText('没有找到匹配的动态')).toBeVisible()
    await page.getByLabel('搜索动态').fill(text)
    await post.getByRole('button', { name: '更多操作' }).click()
    await button(page, '删除动态').click()
    await button(page, '删除').click()
    await expect(post).toHaveCount(0)
    expect((await other.request.get(image)).status()).toBe(404)
    await expect(other.getByRole('article').filter({ hasText: text })).toHaveCount(0)
    await expect(other.getByRole('main')).toBeVisible()
    expect(await other.locator('.moment-compact').evaluate(el => el.getBoundingClientRect().top))
      .toBeGreaterThanOrEqual(await other.locator('main').evaluate(el => el.getBoundingClientRect().top))
  } finally {
    await other.close()
  }
})
