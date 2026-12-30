import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { startService } from '../../api/service.mjs'
import { webFrontend } from '../../web/host.mjs'
import { password } from './account'

test('register design changes and complaints, create, link, navigate back and unlink defects', async ({ page, browser }, info) => {
  test.setTimeout(60000)
  const server = await startService({ port: 0, filename: ':memory:',
    frontend: webFrontend(undefined, { dist: process.env.SIB_TEST_WEB_DIST || resolve('dist'), storage: null }) })
  const url = server.url + '/team'
  const viewer = await browser.newPage()
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const click = (name: string) => button(name).click()
  const screenshot = async (name: string) => {
    await page.mouse.move(0, 0)
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: info.outputPath(name + '.png'), animations: 'disabled' })
  }
  const change = async (data: object) => {
    const res = await page.request.post(url + '/api/changes', { data: { project: 1, ...data } })
    expect(res.ok(), await res.text()).toBeTruthy()
    return (await res.json()).result
  }
  try {
    const response = await page.request.post(url + '/api/auth/register', {
      data: { login: 'owner', name: '林青', password, project: '智能温控器' },
    })
    const owner = (await response.json()).member
    const { code } = await (await page.request.post(url + '/api/admin/invites', { data: { project: 1, role: '观察员' } })).json()
    await viewer.request.post(url + '/api/auth/register', { data: { login: 'reader', name: '李欣', password, code } })
    for (const [type, title, subject, status, date] of [
      ['design', '优化待机唤醒策略', '低功耗管理', '待处理', '2026-12-22'],
      ['design', '调整温控面板按键间距', '面板结构', '已完成', '2026-12-24'],
      ['design', '更新蓝牙配对超时机制', '无线连接', '待处理', '2026-12-26'],
      ['complaint', '升级后无法自动连接网关', '和悦酒店', '跟进中', '2026-12-23'],
      ['complaint', '夜间模式下指示灯偏亮', '南桥公寓', '已完成', '2026-12-25'],
    ]) await change({ kind: 'defectSource', action: 'create', type,
      fields: { title, subject, status, date, owner, reference: '', detail: '' } })
    const first = await change({ kind: 'create', fields: { title: '温度校准值在重启后丢失', priority: 1, owner } })
    const second = await change({ kind: 'create', fields: { title: '低温环境下传感器读数跳变', owner } })
    await change({ kind: 'create', fields: { title: '设备休眠后未上报电量' } })
    await change({ kind: 'edit', targets: [{ id: first, rev: 1 }], fields: { state: 1 } })
    await page.goto(url)
    await click('缺陷跟踪')
    await page.getByLabel('项目导航').getByRole('button', { name: '缺陷来源', exact: true }).click()
    for (const width of [1080, 1280, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      const label = button('设计变更管理').locator('.truncate')
      await expect.poll(() => label.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
    }
    await click('收藏客诉管理')
    await click('设计变更管理')
    await click('登记设计变更')
    await page.getByLabel('设计变更标题').fill('温度传感器校准算法调整')
    await page.getByLabel('变更范围').fill('传感器模块 / 固件 V2.4')
    await page.getByLabel('变更日期').fill('2026-12-30')
    await page.getByLabel('变更单号').fill('ECN-2026-018')
    await page.getByLabel('变更说明').fill('调整低温区间的补偿曲线，校准参数改为本地持久化存储。重点验证冷启动后的温度读数和断电恢复。')
    await page.getByRole('dialog').getByRole('button', { name: '跟进中' }).click()
    await screenshot('register')
    await click('确认登记')
    await expect(page.locator('.source-detail h2')).toHaveText('温度传感器校准算法调整')
    await click('关联已有缺陷')
    await page.getByLabel('温度校准值在重启后丢失').check()
    await page.getByLabel('搜索缺陷').fill('SIB-' + second)
    await page.getByLabel('低温环境下传感器读数跳变').check()
    await page.getByLabel('搜索缺陷').fill('')
    await screenshot('link')
    await click('确认关联')
    await expect(page.locator('.source-issue')).toHaveCount(2)
    await click('新建缺陷')
    await expect(page.locator('.dialog .issue-source-line')).toContainText('设计变更')
    await page.locator('.dialog input[value="温度传感器校准算法调整"]').fill('校准完成后面板温度未及时刷新')
    await click('创建缺陷')
    await expect(page.locator('.drawer .issue-source-line')).toContainText('设计变更')
    await page.keyboard.press('Escape')
    await expect(page.locator('.source-issue')).toHaveCount(3)
    await expect(page.locator('.toast')).toHaveCount(0)
    await screenshot('design')
    await click('客诉管理')
    await click('登记客诉')
    await page.getByLabel('客诉标题').fill('断电恢复后室温显示偏高')
    await page.getByLabel('客户名称').fill('青禾智慧园区')
    await page.getByLabel('反馈日期').fill('2026-12-29')
    await page.getByLabel('客诉单号').fill('SR-1229-03')
    await page.getByLabel('客诉内容').fill('客户反馈，园区部分终端断电重启后，显示温度比现场实测值高约 3°C，重新校准后恢复正常。')
    await click('确认登记')
    await click('编辑')
    await page.getByRole('dialog').getByRole('button', { name: '跟进中' }).click()
    await click('保存修改')
    await click('关联已有缺陷')
    await page.getByLabel('温度校准值在重启后丢失').check()
    await click('确认关联')
    await expect(page.locator('.source-issue')).toHaveCount(1)
    await expect(page.locator('.toast')).toHaveCount(0)
    await screenshot('complaint')
    await page.reload()
    await expect(page.locator('.source-detail h2')).toHaveText('断电恢复后室温显示偏高')
    await page.locator('.source-open').click()
    await expect(page.locator('.drawer .issue-source-line')).toHaveCount(2)
    await page.locator('.drawer .issue-source-line').filter({ hasText: '设计变更' }).click()
    await expect(page.locator('.source-issue')).toHaveCount(3)
    await viewer.goto(url)
    const sourceCell = (title: string) => viewer.locator('tbody tr').filter({ hasText: title }).locator('.col-source')
    const linked = sourceCell('温度校准值在重启后丢失')
    await expect(viewer.locator('th.col-source')).toHaveText('缺陷来源')
    await expect(linked).toHaveText('设计变更、客诉')
    await expect(linked).toHaveAttribute('title', /ECN-2026-018.*SR-1229-03/s)
    await expect(sourceCell('低温环境下传感器读数跳变')).toHaveText('设计变更')
    await expect(sourceCell('设备休眠后未上报电量')).toHaveText('未关联')
    for (const width of [1440, 1080, 921, 390]) {
      await viewer.setViewportSize({ width, height: 900 })
      await viewer.evaluate(() => document.fonts.ready)
      await expect(linked).toBeVisible()
      const overflow = await viewer.locator('.table-wrap, th, td.col-source')
        .evaluateAll(els => els.filter(el => el.scrollWidth > el.clientWidth).map(el => el.className))
      expect(overflow, String(width)).toEqual([])
      if (width === 1440 || width === 390)
        await viewer.screenshot({ path: info.outputPath('issue-sources-' + width + '.png'), animations: 'disabled' })
    }
    await viewer.setViewportSize({ width: 1440, height: 900 })
    await viewer.locator('th.col-source button').click()
    await expect(viewer.locator('th.col-source')).toHaveAttribute('aria-sort', 'ascending')
    await expect(viewer.locator('td.col-source').last()).toHaveText('未关联')
    const action = (name: string) => viewer.getByRole('button', { name, exact: true }).click()
    await action('更多筛选')
    await action('组合筛选')
    await viewer.getByLabel('筛选字段').selectOption('source')
    await viewer.getByLabel('条件值').fill('客诉')
    await action('确定')
    await expect(viewer.locator('td.col-source')).toHaveText(['设计变更、客诉'])
    const download = viewer.waitForEvent('download')
    await action('导出')
    const csv = await readFile(await (await download).path(), 'utf8')
    expect(csv).toContain('"所属模块","缺陷来源","负责人"')
    expect(csv).toContain('"设计变更、客诉","林青"')
    await viewer.goto(url + '#sources/design')
    await expect(viewer.locator('.source-issue')).toHaveCount(3)
    await expect.poll(() => viewer.getByRole('button', { name: '设计变更管理', exact: true }).locator('.truncate')
      .evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0)
    await expect(viewer.getByRole('button', { name: '登记设计变更' })).toHaveCount(0)
    await expect(viewer.locator('.source-actions button')).toHaveCount(0)
    await page.setViewportSize({ width: 390, height: 844 })
    await screenshot('mobile')
    await click('返回列表')
    await page.getByLabel('搜索来源').fill('ECN-2026')
    await expect(page.locator('.source-row')).toHaveCount(1)
    await page.locator('.source-row').click()
    await click('解除关联 SIB-' + first)
    await click('确认解除')
    await expect(page.locator('.source-issue')).toHaveCount(2)
    await page.goto(url + '#sources/complaint')
    await page.locator('.source-row').first().click()
    await expect(page.locator('.source-issue')).toHaveCount(1)
    await viewer.goto(url)
    await expect(linked).toHaveText('客诉')
  } finally {
    await viewer.close()
    await server.close()
  }
})
