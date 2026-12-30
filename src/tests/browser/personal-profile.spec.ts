import { expect, test, type Page } from '@playwright/test'
import type { Activity, Issue, Workspace } from '../../shared/workspace-types'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

async function setup(page: Page, sample: 'recent' | 'empty' | 'year' = 'recent', configure?: (data: Workspace) => void) {
  const now = sample === 'year' ? new Date(2026, 8, 16) : new Date()
  now.setHours(16, 30, 0, 0)
  await page.clock.setFixedTime(now)
  function time(days: number, hour: number, minute: number) {
    return new Date(now.getFullYear(), now.getMonth(), now.getDate() - days, hour, minute).getTime()
  }
  function issue(id: number, project: number, title: string, days: number, updates: Activity[] = []): Issue {
    const created = time(days, 9, 25)
    const reporter = id % 2 ? 1 : 2
    return {
      id, project, title, created, reporter, updated: updates.at(-1)?.time ?? created,
      owner: id % 3 ? 1 : 2, followers: id % 3 ? [] : [1], state: id % 4, priority: 1, description: '',
      module: 0, version: 0, environment: 0, rev: 1, tags: [],
      history: [{ user: reporter, time: created, action: '创建了缺陷' }, ...updates],
    }
  }
  const data: Workspace = {
    actor: 1, seen: { 1: now.getTime() },
    projects: [{ id: 1, name: '移动客户端' }, { id: 2, name: '订单中心', workflow: 'kanban' },
      { id: 3, name: '运营管理平台' }, { id: 4, name: '未授权项目' }],
    members: [
      { id: 2, name: '陈良', role: '开发工程师', projects: [1, 2] },
      { id: 1, name: '林晓', role: '测试工程师', projects: [1, 2, 3] },
    ],
    issues: sample === 'empty' ? [] : [
      issue(139, 2, '取消订单后优惠券未自动退回', 2, [
        { user: 2, time: time(1, 14, 30), text: '其他人的评论' },
        { user: 1, time: time(0, 15, 42), text: '已在预发布环境复测，优惠券余额恢复正常。' },
      ]),
      issue(137, 1, '切换网络后消息列表未刷新', 1, [
        { user: 1, time: time(0, 13, 18), action: '将状态从待处理改为处理中', fromState: 0, toState: 1 },
      ]),
      issue(135, 3, '导出报表时日期范围偏移一天', 0),
      issue(132, 1, '搜索结果页返回时滚动位置丢失', 3, [
        { user: 1, time: time(1, 16, 28), action: '修改了优先级' },
      ]),
      issue(131, 2, '订单详情中收货地址显示不完整', 4, [
        { user: 1, time: time(3, 11, 30), text: '已补充复现步骤。' },
        { user: 1, time: time(1, 11, 15), action: '归档了验证方案 V1' },
      ]),
      issue(129, 3, '成员列表筛选条件未保留', 6),
      issue(128, 1, '消息中心未读数量更新不及时', 5),
      issue(127, 4, '不应出现在个人主页', 0),
    ],
  }
  if (sample === 'year') {
    let seed = 17
    const random = () => (seed = seed * 16807 % 2147483647) / 2147483647
    for (let days = 7; days <= 380; days++) {
      const weekday = new Date(time(days, 10, 0)).getDay()
      if (random() < (weekday % 6 ? 0.2 : 0.9)) continue
      const n = Math.floor(random() ** 2 * 10)
      const updates = Array.from({ length: n }, (_, i) => ({
        user: 1, time: time(days, 11, i), action: '修改了优先级',
      }))
      data.issues.push(issue(201 + days * 2, days % 3 + 1, '订单回归验证', days, updates))
    }
    const project = data.projects[0]
    project.testPlans = [{ id: 1, name: '客户端回归', rev: 1, cases: [{
      id: 1, code: 'APP-023', title: '弱网环境下重新加载消息列表', module: '消息', result: 1,
      executor: 1, executed: time(0, 14, 20),
    }] }]
    project.baselines = [{
      id: 1, name: '移动端发布验收', description: '', rev: 1, owner: 2, reviewer: 1, created: time(2, 11, 20),
      planId: 1, planName: '客户端回归', completed: time(0, 10, 45), items: [], decisions: [],
    }]
  }
  configure?.(data)
  await page.route('**/team/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/auth/status')) return route.fulfill({ json: { member: 1 } })
    if (path.endsWith('/auth/profile')) return route.fulfill({ json: { login: 'lin.xiao', profile: {
      department: '质量保障部', position: '测试工程师', email: 'lin.xiao@example.com', phone: '010-5550 6132',
      bio: '负责移动客户端与订单中心的功能测试、回归验证和版本验收。', updated: time(1, 14, 25), rev: 1,
    } } })
    if (path.endsWith('/sync')) return route.fulfill({ json: { type: 'reset', cursor: 'profile', ...data } })
    if (path.endsWith('/events')) return route.fulfill({ status: 204 })
    if (path.endsWith('/attachments')) return route.fulfill({ json: { attachments: [] } })
    if (path.endsWith('/shared-views') && route.request().method() === 'POST')
      return route.fulfill({ json: { actor: 1, project: 0, home: { home: 'today', rev: 1 } } })
    return route.abort()
  })
  await page.goto('/')
  await expect(page.locator('h1')).toHaveText('缺陷管理 · 移动客户端')
}

test('brand icon and name open the same authorized summary and shortcuts override saved tabs', async ({ page }, info) => {
  await setup(page, 'recent', data => { data.seen[1] = 0 })
  const trigger = button(page, 'SibTrack 个人快捷菜单')
  const menu = page.getByRole('dialog', { name: 'SibTrack 个人快捷菜单' })
  const item = (name: string | RegExp) => menu.getByRole('button', { name })
  await trigger.locator('img').click()
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  await expect(menu).toContainText('林晓')
  await expect(menu).toContainText('测试工程师')
  await expect(menu.locator('.profile-counts button')).toHaveText(['4我负责的', '5我创建的', '3我关注的'])
  await expect(item(/我的项目/)).toContainText('3')
  await expect(item(/新建缺陷/)).toContainText('移动客户端')
  await expect(item(/消息中心/)).toContainText('3')
  await expect(item('个人主页')).toBeFocused()
  expect(await menu.evaluate(el => el.scrollHeight - el.clientHeight)).toBe(0)
  await page.mouse.move(0, 0)
  await page.screenshot({ path: info.outputPath('summary.png'), animations: 'disabled',
    clip: { x: 0, y: 0, width: 660, height: 560 } })
  await page.keyboard.press('ArrowDown')
  await expect(item(/我负责的/)).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(trigger).toBeFocused()
  await trigger.locator('strong').click()
  await item(/我关注的/).click()
  await expect(menu).toBeHidden()
  await expect(page.locator('.profile-issue')).toHaveCount(3)
  await trigger.click()
  await item(/我负责的/).click()
  await expect(page.locator('.profile-issue')).toHaveCount(4)
  await trigger.click()
  await item('偏好设置').click()
  await expect(page).toHaveURL(/#profile\/settings$/)
  await trigger.click()
  await item(/我创建的/).click()
  await expect(page.locator('.profile-issue')).toHaveCount(5)
  await trigger.click()
  await item('个人主页').click()
  await expect(page).toHaveURL(/#profile$/)
  await expect(button(page, '返回缺陷管理')).toBeVisible()
  await trigger.click()
  await item(/新建缺陷/).click()
  await expect(page.getByRole('dialog', { name: '新建缺陷' })).toBeVisible()
  await expect(menu).toHaveCount(0)
  await page.keyboard.press('Escape')
  await trigger.click()
  await item(/消息中心/).click()
  await expect(page.getByRole('dialog', { name: '消息中心' })).toBeVisible()
})

test('brand menu stays inside the mobile viewport and releases the navigation layer', async ({ page }, info) => {
  await setup(page)
  await page.setViewportSize({ width: 390, height: 844 })
  const trigger = button(page, 'SibTrack 个人快捷菜单')
  const menu = page.getByRole('dialog', { name: 'SibTrack 个人快捷菜单' })
  await button(page, '展开导航').click()
  await trigger.click()
  await expect(menu).toBeInViewport({ ratio: 1 })
  await page.mouse.move(0, 0)
  await page.screenshot({ path: info.outputPath('summary-mobile.png'), animations: 'disabled' })
  await page.setViewportSize({ width: 320, height: 480 })
  await expect(menu).toBeInViewport({ ratio: 1 })
  expect(await menu.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
  await menu.getByRole('button', { name: /我的项目/ }).click()
  await expect(page.locator('#workspace-nav')).toBeHidden()
  await expect(page.locator('.stage')).toHaveJSProperty('inert', false)
  await expect(page.locator('.profile-projects button').first()).toBeFocused()
  await button(page, '展开导航').click()
  await trigger.click()
  await page.setViewportSize({ width: 1024, height: 720 })
  await expect(menu).toBeHidden()
})

test('brand respects hidden menus and read-only access without interfering with sidebar collapse', async ({ page }) => {
  await setup(page, 'empty', data => {
    data.members[1].role = '观察员'
    data.menuCatalog = { rev: 1, items: [{ key: '我的工作台', parent: '个人工作区', hidden: true }] }
  })
  const trigger = button(page, 'SibTrack 个人快捷菜单')
  const menu = page.getByRole('dialog', { name: 'SibTrack 个人快捷菜单' })
  await trigger.press('Enter')
  await expect(menu).toContainText('观察员')
  await expect(menu).not.toContainText(/我的工作台|新建缺陷/)
  await expect(menu.locator('.profile-counts strong')).toHaveText(['0', '0', '0'])
  await trigger.click()
  await expect(menu).toBeHidden()
  await trigger.click()
  await page.locator('h1').click()
  await expect(menu).toBeHidden()
  await button(page, '收起侧栏').click()
  await button(page, '展开侧栏').click()
  await expect(button(page, '收起侧栏')).toBeFocused()
})

test('own avatar opens the personal profile, filters authorized work and restores the return path', async ({ page }, info) => {
  await setup(page)
  const profile = page.getByRole('region', { name: '个人主页' })
  await page.locator('.account .avatar').click()
  await expect(page).toHaveURL(/#profile$/)
  await expect(profile).toContainText('林晓')
  await expect(profile).not.toContainText(/未授权项目|不应出现在个人主页|其他人的评论/)
  await expect(page.locator('.profile-event, .profile-settings, .user-profile')).toHaveCount(0)
  await expect(profile.getByRole('navigation')).toHaveAccessibleName('个人菜单')
  await expect(profile.getByRole('button', { name: /我的项目/ })).toContainText('3')
  await expect(profile.getByRole('button', { name: /我负责的/ })).toContainText('4')
  await page.mouse.move(0, 0)
  await page.screenshot({ path: info.outputPath('menu.png'), animations: 'disabled' })
  await button(page, '业务').click()
  await expect(page).toHaveURL(/#profile\/business$/)
  await expect(profile).not.toContainText(/未授权项目|不应出现在个人主页|其他人的评论|邮件提醒|修改密码/)
  await expect(page.locator('.profile-event')).toHaveCount(10)
  await page.mouse.move(0, 0)
  await page.screenshot({ path: info.outputPath('profile.png'), animations: 'disabled' })
  await button(page, '今天 · 3 条动态').click()
  await expect(page.locator('.profile-event')).toHaveCount(3)
  await page.locator('.profile-event').first().click()
  await expect(page.locator('.detail-project')).toHaveText('订单中心')
  await page.keyboard.press('Escape')
  await expect(button(page, '今天 · 3 条动态')).toHaveAttribute('aria-pressed', 'true')
  await button(page, '清除日期筛选').click()
  await profile.getByRole('button', { name: /我负责的/ }).click()
  await expect(page.locator('.profile-issue')).toHaveCount(4)
  await expect(page.locator('.profile-issue').first()).toContainText('已发布')
  await page.screenshot({ path: info.outputPath('owned.png'), animations: 'disabled' })
  await profile.getByRole('button', { name: /我负责的/ }).press('ArrowRight')
  await expect(page.locator('.profile-issue')).toHaveCount(5)
  await profile.getByRole('button', { name: /我关注的/ }).click()
  await expect(page.locator('.profile-issue')).toHaveCount(3)
  await button(page, '订单中心').click()
  await expect(page.locator('.crumbs')).toContainText('订单中心')
  await button(page, '返回个人主页').click()
  await expect(page.locator('.profile-issue')).toHaveCount(3)
  await button(page, '返回个人主页').click()
  await expect(page).toHaveURL(/#profile$/)
  await button(page, '返回缺陷管理').click()
  await expect(page.locator('.crumbs')).toContainText('移动客户端')
  await page.locator('.group .self-avatar').click()
  await page.reload()
  await expect(profile).toBeVisible()
  await button(page, '修改密码').click()
  await expect(page.getByRole('dialog', { name: '修改密码' })).toBeVisible()
  await page.keyboard.press('Escape')
  await button(page, '配置').click()
  await expect(page).toHaveURL(/#profile\/settings$/)
  await profile.getByRole('button', { name: '我的工作台' }).click()
  await expect(profile.getByRole('button', { name: '我的工作台' })).toHaveAttribute('aria-pressed', 'true')
  await page.reload()
  await expect(profile.getByRole('button', { name: '我的工作台' })).toHaveAttribute('aria-pressed', 'true')
  await button(page, '返回个人主页').click()
  await expect(page).toHaveURL(/#profile$/)
})

test('mobile navigation, project member shortcut and draft guard work independently', async ({ page }, info) => {
  await setup(page)
  const owner = page.locator('td.col-owner').filter({ hasText: '林晓' }).first()
  await owner.locator('.self-avatar').click()
  await button(page, '返回缺陷管理').click()
  await owner.locator('.quick').click()
  await expect(page.locator('.popup')).toContainText('陈良')
  await page.keyboard.press('Escape')
  await button(page, '查看项目成员').click()
  await page.locator('.access-row .self-avatar').click()
  await button(page, '缺陷动态').click()
  await page.locator('.profile-event').first().click()
  await page.getByPlaceholder('添加评论…').fill('未完成的评论')
  page.once('dialog', (dialog) => dialog.dismiss())
  await page.locator('.byline .avatar').click()
  await expect(page.getByPlaceholder('添加评论…')).toHaveValue('未完成的评论')
  page.once('dialog', (dialog) => dialog.accept())
  await page.locator('.byline .avatar').click()
  await expect(page.locator('.drawer')).toHaveCount(0)
  await button(page, '返回个人主页').click()
  await button(page, '返回项目成员').click()
  await page.setViewportSize({ width: 390, height: 844 })
  await button(page, '展开导航').click()
  await button(page, '个人主页').press('Enter')
  await expect(page.locator('.stage')).toHaveJSProperty('inert', false)
  await expect(page.locator('.crumbs')).toContainText('个人主页')
  await expect(page.locator('#workspace-nav')).toBeHidden()
  for (const name of ['业务', '配置', '账号']) await expect(button(page, name)).toBeInViewport()
  await page.locator('.profile-name h1').click()
  await page.screenshot({ path: info.outputPath('mobile.png'), animations: 'disabled' })
  for (const width of [320, 390, 768, 921, 1001, 1280]) {
    await page.setViewportSize({ width, height: 844 })
    for (const item of ['main', '.topbar'])
      expect(await page.locator(item).evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: /我的项目/ }).click()
  await expect(page.locator('.profile-projects button').first()).toBeFocused()
  await expect(button(page, '订单中心')).toBeInViewport()
})

test('the menu remains accessible and an empty account can reach its settings', async ({ page }) => {
  await setup(page, 'empty')
  await button(page, '账号菜单').click()
  const menu = page.getByRole('dialog', { name: '账号菜单' })
  await expect(menu.getByRole('button', { name: '退出登录' })).toBeVisible()
  await menu.getByRole('button', { name: '个人主页' }).click()
  await expect(page.locator('.usage-total')).toHaveText('暂无活动')
  await expect(page.locator('.usage-grid [data-level="0"]')).toHaveCount(365)
  await button(page, '业务').click()
  await expect(page.getByText('暂无缺陷动态')).toBeVisible()
  await button(page, '配置').click()
  await button(page, '设置邮件提醒').click()
  await expect(page.getByRole('dialog', { name: '邮件提醒' })).toBeVisible()
})

test('usage heatmap filters the year, previews daily work and restores the selected date', async ({ page }, info) => {
  await setup(page, 'year')
  await button(page, '个人主页').click()
  const heat = page.getByRole('region', { name: '使用热度' })
  const today = heat.locator('[aria-current=date]')
  const details = heat.getByRole('region', { name: '当日活动' })
  const filter = heat.getByRole('group', { name: '活动类型' })
  await expect(heat.locator('[data-day]')).toHaveCount(365)
  await expect(today).toHaveAccessibleName(/2026年9月16日 周三.*5 次活动/)
  await page.mouse.move(0, 0)
  await page.screenshot({ path: info.outputPath('calendar.png'), animations: 'disabled' })
  await today.hover()
  await expect(page.getByRole('tooltip')).toContainText('缺陷 3 · 测试 1 · 评审 1')
  await page.screenshot({ path: info.outputPath('hover.png'), animations: 'disabled' })
  await today.click()
  await expect(details.locator('.usage-entry')).toHaveCount(5)
  await page.mouse.move(0, 0)
  await page.screenshot({ path: info.outputPath('day.png'), animations: 'disabled' })
  await details.locator('.usage-entry').first().click()
  await expect(page.locator('.detail-project')).toHaveText('订单中心')
  await page.keyboard.press('Escape')
  await expect(today).toHaveAttribute('aria-pressed', 'true')
  await filter.getByText('测试').click()
  await expect(details.locator('.usage-entry')).toHaveCount(1)
  await expect(details).toContainText('APP-023')
  await expect(heat.locator('.usage-total')).toHaveText('1 次活动')
  await details.locator('.usage-entry').click()
  await expect(page.locator('.crumbs')).toContainText('测试评审')
  await page.goBack()
  await expect(details).toContainText('APP-023')
  await button(page, '收起当日活动').click()
  await expect(today).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(heat.locator('[data-day="2026-09-09"]')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(details).toContainText('暂无活动')
  await page.keyboard.press('Escape')
  await expect(details).toHaveCount(0)
  await filter.getByText('全部').click()
  await button(page, '热度时间范围：近一年').click()
  await button(page, '2025 年').click()
  await expect(heat.locator('[data-day]').first()).toHaveAttribute('data-day', '2025-01-01')
  await expect(heat.locator('[data-day]').last()).toHaveAttribute('data-day', '2025-12-31')
  await button(page, '热度时间范围：2025 年').click()
  await button(page, '2026 年').click()
  await expect(heat.locator('[data-day]').last()).toHaveAttribute('data-day', '2026-09-16')
  await button(page, '热度时间范围：2026 年').click()
  await button(page, '近一年').click()
  await expect(heat.locator('[data-day]')).toHaveCount(365)
})

test.describe('touch calendar', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } })

  test('opens at the latest week and supports paging and tapping a day', async ({ page }, info) => {
    await setup(page, 'year')
    await button(page, '展开导航').tap()
    await button(page, '个人主页').tap()
    const heat = page.getByRole('region', { name: '使用热度' })
    const today = heat.locator('[aria-current=date]')
    await expect(today).toBeInViewport()
    await expect(button(page, '查看更晚的日期')).toBeDisabled()
    await page.screenshot({ path: info.outputPath('compact.png'), animations: 'disabled' })
    await button(page, '查看更早的日期').tap()
    await expect(today).not.toBeInViewport()
    await button(page, '查看更晚的日期').tap()
    await expect(today).toBeInViewport()
    await today.tap()
    await expect(heat).toContainText('取消订单后优惠券未自动退回')
    await heat.getByRole('group', { name: '活动类型' }).getByText('评审').tap()
    await expect(heat.locator('.usage-entry')).toHaveCount(1)
    await expect(heat.locator('.usage-entry')).toContainText('移动端发布验收')
    await page.setViewportSize({ width: 320, height: 700 })
    await expect(today).toBeInViewport()
    expect(await heat.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
    await today.tap()
    await expect(heat.locator('.usage-details')).toHaveCount(0)
  })
})

test('menu shortcuts, section navigation, direct links and browser history', async ({ page }, info) => {
  await setup(page)
  await button(page, '个人主页').click()
  const profile = page.getByRole('region', { name: '个人主页' })
  await profile.getByRole('button', { name: /我关注的/ }).press('Enter')
  await expect(profile.locator('.profile-issue')).toHaveCount(3)
  await button(page, '配置').click()
  await button(page, '业务').click()
  await expect(profile.locator('.profile-issue')).toHaveCount(3)
  await page.goBack()
  await expect(profile.getByRole('button', { name: '用户资料' })).toBeVisible()
  await profile.getByRole('button', { name: /界面动效/ }).click()
  await expect(profile.getByRole('button', { name: '开启' })).toBeFocused()
  await profile.getByRole('button', { name: '关闭' }).click()
  await page.mouse.move(0, 0)
  await page.screenshot({ path: info.outputPath('settings.png'), animations: 'disabled' })
  await button(page, '账号').click()
  await expect(page).toHaveURL(/#profile\/account$/)
  await expect(profile).toContainText('质量保障部')
  await expect(profile).not.toContainText(/近 7 天动态|默认首页|界面动效/)
  await page.mouse.move(0, 0)
  await page.screenshot({ path: info.outputPath('account.png'), animations: 'disabled' })
  await button(page, '返回个人主页').click()
  await expect(profile.getByRole('button', { name: /界面动效/ })).toContainText('关闭')
  await button(page, '更换头像').click()
  await expect(page.getByRole('dialog', { name: '修改头像' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.goto('/#profile/business')
  await expect(profile.locator('.profile-event')).toHaveCount(10)
  await page.reload()
  await expect(profile.locator('.profile-event')).toHaveCount(10)
  await button(page, '个人主页').click()
  await expect(page).toHaveURL(/#profile$/)
  for (const name of ['业务', '配置', '账号']) {
    await button(page, name).click()
    await expect(button(page, name)).toHaveAttribute('aria-current', 'page')
    for (const width of [320, 390, 768, 921, 1001, 1280]) {
      await page.setViewportSize({ width, height: 844 })
      for (const item of ['main', '.topbar'])
        expect(await page.locator(item).evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
    }
  }
})
