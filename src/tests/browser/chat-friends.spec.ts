import { expect, test, type Page } from '@playwright/test'
import { resolve } from 'node:path'
import { startService } from '../../api/service.mjs'
import { webFrontend } from '../../web/host.mjs'
import { password } from './account'

test('friends: request, accept, choose a mixed audience, restore draft and revoke', async ({ page, browser }, info) => {
  test.setTimeout(65000)
  const server = await startService({ port: 0, filename: ':memory:',
    frontend: webFrontend(undefined, { dist: process.env.SIB_TEST_WEB_DIST || resolve('dist'), storage: null }) })
  const url = server.url + '/team'
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true })
  const third = await browser.newPage()
  const button = (p: Page, name: string) => p.getByRole('button', { name, exact: true })
  const click = (name: string) => button(page, name).click()
  async function post(p: Page, path: string, data: object, actor?: number) {
    const res = await p.request.post(url + '/api/' + path, { data, headers: actor ? { 'X-Sib-Actor': String(actor) } : {} })
    expect(res.ok(), await res.text()).toBeTruthy()
    return res.json()
  }
  async function account(p: Page, login: string, name: string, role = '开发工程师') {
    const { code } = await post(page, 'admin/invites', { project: 1, role })
    return (await post(p, 'auth/register', { login, name, password, code })).member
  }
  try {
    const { member: actor } = await post(page, 'auth/register', {
      login: 'linqing', name: '林青', password, project: '协作平台',
    })
    const friend = await account(mobile, 'zhouyan', '周妍')
    const colleague = await account(third, 'chenliang', '陈良', '测试工程师')
    async function teammate(login: string, name: string) {
      const tmp = await browser.newPage()
      try { return await account(tmp, login, name) } finally { await tmp.close() }
    }
    const fourth = await teammate('wuli', '吴丽')
    const fifth = await teammate('luming', '陆明')
    let rev = 0
    async function department(name: string, parentId?: number, people: number[] = []) {
      const result = await post(page, 'admin/departments', { actor, rev, action: 'create', name, parentId })
      rev = result.rev
      if (people.length) rev = (await post(page, 'admin/departments', {
        actor, rev, action: 'assign', id: result.id, members: people.map(id => ({ id, rev: 0 })),
      })).rev
      return result.id
    }
    const root = await department('研发中心')
    const parent = await department('平台技术部', root, [fourth])
    await department('客户端组', parent, [actor])
    await department('质量保障部', root, [colleague])
    await department('产品设计部', undefined, [friend, fifth])
    await post(page, 'chat/1/contacts', { kind: 'save', rev: 0, name: '版本评审组', members: [colleague, fourth] }, actor)
    await post(third, 'chat/1/friends', { kind: 'request', member: actor }, colleague)
    await page.goto(url + '#chat')
    await mobile.goto(url + '#chat')
    await click('好友')
    await button(mobile, '好友').click()
    await click('添加周妍为好友')
    await expect(button(page, '撤回向周妍的好友申请')).toBeVisible()
    await button(mobile, '接受林青的好友申请').click()
    await expect(button(page, '周妍的好友设置')).toBeVisible()
    await page.mouse.move(0, 0)
    await page.locator('.chat-inbox').screenshot({ path: info.outputPath('friends.png'), animations: 'disabled' })
    await click('与周妍私聊')
    await expect(button(page, '已是好友')).toBeVisible()
    await page.goto(url + '#moments')
    await click('发布动态')
    await page.getByLabel('动态内容').fill('新版本联调完成，感谢大家这周一起验证！')
    await expect(button(page, '谁可以看')).toContainText('部门及好友')
    await expect(page.locator('.audience-note')).toContainText('研发中心及其下级部门、全部好友')
    await expect(page.locator('.audience-note')).toContainText('3 人可见')
    await page.locator('.dialog:has(.moment-compose)').screenshot({ path: info.outputPath('default.png'), animations: 'disabled' })
    await click('查看范围内成员')
    await expect(page.locator('.audience-people')).toContainText('周妍')
    await expect(page.locator('.audience-people')).not.toContainText('陆明')
    await page.keyboard.press('Escape')
    await click('谁可以看')
    await page.getByRole('button', { name: /^部分可见/ }).click()
    const picker = page.locator('.dialog:has(.audience-picker)')
    const check = (name: string) => picker.getByRole('checkbox', { name, exact: true })
    await check('研发中心').check()
    await expect(check('质量保障部')).toBeChecked()
    await expect(check('质量保障部')).toBeDisabled()
    await check('研发中心').uncheck()
    await check('周妍').check()
    await check('质量保障部').check()
    await expect(picker.locator('.audience-total')).toHaveText('2 人可见')
    await check('产品设计部').check()
    await expect(picker.locator('.audience-total')).toHaveText('3 人可见')
    await click('移除产品设计部')
    await page.mouse.move(0, 0)
    await picker.screenshot({ path: info.outputPath('mixed.png'), animations: 'disabled' })
    await page.setViewportSize({ width: 375, height: 812 })
    expect(await picker.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
    await picker.screenshot({ path: info.outputPath('mobile.png'), animations: 'disabled' })
    await click('确定')
    await click('存草稿')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await page.reload()
    await click('发布动态')
    await expect(page.locator('.audience-note')).toContainText('2 人可见')
    await click('发布')
    const article = page.getByRole('article').first()
    await expect(article).toContainText('部分可见')
    const path = url + '/api/moments/' + await article.getAttribute('data-post-id')
    expect((await mobile.request.get(path)).ok()).toBeTruthy()
    await button(mobile, '林青的好友设置').click()
    await button(mobile, '解除好友关系').click()
    await button(mobile, '确认解除').click()
    await expect(button(mobile, '添加林青为好友')).toBeVisible()
    expect((await mobile.request.get(path)).status()).toBe(404)
    expect((await third.request.get(path)).ok()).toBeTruthy()
  } finally {
    await third.close()
    await mobile.close()
    await server.close()
  }
})
