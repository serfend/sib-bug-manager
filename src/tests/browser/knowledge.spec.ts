import { expect, test } from '@playwright/test'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { startService } from '../../api/service.mjs'
import { webFrontend } from '../../web/host.mjs'
import { password } from './account'

test('project knowledge and model suggestions across all three creation forms', async ({ page }, info) => {
  test.setTimeout(60000)
  const queries: string[] = []
  const advice: Record<string, string> = {
    缺陷: '先对照断电前后的校准值，记录固件版本、断电时长和复测温差，确认是否与已登记问题相同。',
    设计变更: '明确校准值的写入时机与掉电保护策略，补充冷启动、反复断电和旧版本升级的回归验证。',
    客诉: '核对设备批次和固件版本，收集重启前后的显示温度与实测值，并确认重新校准后是否恢复。',
  }
  let fail = false
  const provider = createServer(async (req, res) => {
    if (req.url !== '/v1/chat/completions' || req.headers.authorization !== 'Bearer private-test-token' || fail) {
      res.writeHead(503).end()
      return
    }
    let raw = ''
    for await (const chunk of req) raw += chunk
    const query = JSON.parse(JSON.parse(raw).messages[1].content)
    queries.push(raw)
    if (query.evidence) {
      const comment = query.evidence.find((e: { type: string }) => e.type === '评论')
      const flow = query.evidence.find((e: { type: string }) => e.type === '流程记录')
      const content = JSON.stringify({
        summary: { text: query.code === 'SIB-1' ? '温控器断电后重新上电，校准偏移量恢复为默认值。实验室已复现。' :
          query.evidence[1].text, refs: ['E2'] },
        keywords: ['温度校准', '冷启动', '参数持久化'],
        cause: flow && { text: '校准值只写入了运行内存，重启后未从持久化区恢复。', refs: [flow.id] },
        solution: flow && { text: '校准确认时写入本地存储，启动后校验参数再加载。', refs: [flow.id] },
        verification: comment && { text: '断电 30 秒后冷启动，连续 5 次复测均保留校准值。', refs: [comment.id] },
      })
      res.end(JSON.stringify({ choices: [{ message: { content } }] }))
      return
    }
    const content = JSON.stringify({ matches: [
      { code: 'SIB-1', score: 96, reason: '都在断电重启后出现校准数据异常。' },
      { code: 'KB-1', score: 89, reason: '可参考校准值持久化与冷启动排查步骤。' },
      { code: 'CS-002', score: 83, reason: '重启后温度偏高，触发条件相近。' },
      { code: 'SIB-999', score: 100, reason: '不可见记录' },
    ], advice: advice[query.type] })
    res.end(JSON.stringify({ choices: [{ message: { content } }] }))
  })
  await new Promise<void>(done => provider.listen(0, '127.0.0.1', done))
  const endpoint = 'http://127.0.0.1:' + (provider.address() as { port: number }).port + '/v1'
  const server = await startService({ port: 0, filename: ':memory:',
    frontend: webFrontend(undefined, { dist: process.env.SIB_TEST_WEB_DIST || resolve('dist'), storage: null }) })
  const url = server.url + '/team'
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const click = (name: string) => button(name).click()
  const capture = async (name: string) => {
    await page.mouse.move(0, 0)
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: info.outputPath(name + '.png'), animations: 'disabled' })
    const overflow = await page.locator('.similarity, .dialog-body, .model-page, .kb-page').evaluateAll(nodes =>
      nodes.filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className))
    expect(overflow).toEqual([])
  }
  const post = async (path: string, data: object) => {
    const response = await page.request.post(url + '/api/' + path, { data })
    expect(response.ok(), await response.text()).toBeTruthy()
    return response.json()
  }
  const change = (data: object) => post('changes', { project: 1, ...data })
  try {
    const { member: owner } = await post('auth/register', { login: 'owner', name: '林青', password, project: '智能温控器' })
    for (const [type, title, subject, detail] of [
      ['design', '温度校准参数改为本地持久化', '温控固件', '写入校准区后增加校验步骤。'],
      ['complaint', '断电重启后室温显示偏高', '青禾智慧园区', '重启后显示温度比实测值高约 3°C。'],
    ]) await change({ kind: 'defectSource', type, action: 'create',
      fields: { title, subject, detail, owner, status: '跟进中', date: '2026-12-29', reference: '' } })
    await change({ kind: 'create', fields: { title: '断电重启后温度校准值丢失', description: '实验室复测三次后出现异常。', owner } })
    await page.goto(url)
    await click('业务管理')
    await click('知识库')
    await click('新增知识')
    await page.getByLabel('知识标题').fill('温度校准值丢失的排查方法')
    await page.getByLabel('处理建议').fill('1. 记录固件版本、校准偏移量与实测温度。\n2. 断开电源 30 秒，冷启动后读取校准区数据。\n3. 对比写入值和重启后的读数，保留异常日志。')
    await click('保存知识')
    await expect(page.locator('.source-detail h2')).toContainText('排查方法')
    await page.reload()
    await expect(page.locator('.kb-page .source-row')).toHaveCount(4)
    await capture('knowledge')
    await page.getByLabel('搜索知识库').fill('偏移量')
    await expect(page.locator('.kb-page .source-row')).toHaveCount(1)
    await click('系统管理')
    await click('系统配置')
    await click('模型设置')
    await page.getByRole('switch', { name: '启用模型分析' }).click()
    await page.getByLabel('接口地址').fill(endpoint)
    await page.getByLabel('模型名称').fill('quality-assistant')
    await page.getByLabel('API 密钥').fill('private-test-token')
    await click('测试连接')
    await expect(page.getByText(/连接成功/)).toBeVisible()
    await click('保存设置')
    await expect(page.getByText('模型设置已保存')).toBeVisible()
    await expect(page.getByLabel('API 密钥')).toHaveValue('')
    await capture('settings')
    await page.setViewportSize({ width: 390, height: 844 })
    await capture('settings-mobile')
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(url + '#knowledge')
    await expect(page.locator('.kb-page .source-row')).toHaveCount(4)
    await page.setViewportSize({ width: 390, height: 844 })
    await capture('knowledge-mobile')
    await page.setViewportSize({ width: 1440, height: 900 })
    await click('缺陷跟踪')
    await click('缺陷管理')
    await click('新建缺陷')
    const input = page.getByLabel('缺陷标题', { exact: true })
    await input.fill('温度')
    await input.fill('断电恢复后温度校准参数丢失')
    await expect(page.getByText(advice.缺陷)).toBeVisible()
    await expect(page.locator('.sim-item')).toHaveCount(3)
    await expect(page.locator('.similarity')).not.toContainText('SIB-999')
    await capture('defect')
    await page.setViewportSize({ width: 390, height: 844 })
    await capture('defect-mobile')
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.locator('.sim-item button').first().click()
    await expect(page.locator('.sim-preview')).toContainText('实验室复测')
    await page.getByLabel('缺陷描述', { exact: true }).fill('原有描述')
    await click('添加到缺陷描述')
    await expect(page.getByLabel('缺陷描述', { exact: true })).toHaveValue('原有描述\n' + advice.缺陷)
    expect(queries).toHaveLength(2)
    fail = true
    await input.fill('断电重启后温度校准值丢失')
    await expect(page.getByText('模型不可用 · 本地匹配')).toBeVisible()
    await expect(page.locator('.sim-item').first()).toContainText('100%')
    fail = false
    await input.clear()
    await expect(page.locator('.similarity')).toHaveCount(0)
    page.on('dialog', dialog => dialog.accept())
    await page.keyboard.press('Escape')
    await page.getByLabel('项目导航').getByRole('button', { name: '缺陷来源', exact: true }).click()
    for (const [menu, kind, title, file] of [
      ['设计变更管理', '设计变更', '调整断电重启后的温度校准值恢复策略', 'design'],
      ['客诉管理', '客诉', '温控器重新上电后室温读数偏高', 'complaint'],
    ]) {
      await click(menu)
      await click('登记' + kind)
      await page.getByLabel(kind + '标题').fill(title)
      await expect(page.getByText(advice[kind])).toBeVisible()
      await capture(file)
      await page.setViewportSize({ width: 390, height: 844 })
      await capture(file + '-mobile')
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.keyboard.press('Escape')
    }
    expect(queries).toHaveLength(4)
    expect(queries.join('')).not.toMatch(/青禾|实验室复测|保留异常日志/)
    await change({ kind: 'edit', targets: [{ id: 1, rev: 1 }], fields: { state: 1 },
      flowNote: '确认偏移量只写入内存。已改为校准确认时持久化，启动后校验再加载。' })
    await page.goto(url + '#model-settings')
    await click('高')
    await page.getByRole('switch', { name: '自动构建与持续收录' }).click()
    await click('测试连接')
    await expect(page.getByText(/连接成功/)).toBeVisible()
    expect(JSON.parse(queries.at(-1)!).reasoning_effort).toBe('high')
    await click('保存设置')
    await expect(page.getByText('模型设置已保存')).toBeVisible()
    await capture('auto-settings')
    await page.goto(url + '#knowledge')
    await expect(page.locator('.kb-count')).toHaveText('已提炼 3 / 3', { timeout: 10000 })
    await page.locator('.source-row').filter({ hasText: 'SIB-1' }).click()
    await expect(page.locator('.kb-article')).toContainText('运行内存')
    expect(queries).toHaveLength(8)
    await change({ kind: 'comment', targets: [{ id: 1 }], text: '复测：断电 30 秒后冷启动，连续 5 次校准值均未丢失。' })
    await expect(page.locator('.kb-article')).toContainText('连续 5 次', { timeout: 10000 })
    expect(queries).toHaveLength(9)
    expect(queries.at(-1)).toContain('实验室复测')
    expect(queries.at(-1)).toContain('确认偏移量')
    expect(queries.at(-1)).toContain('连续 5 次')
    expect(queries.join('')).not.toContain('青禾')
    await click('验证结果依据')
    await expect(page.locator('.kb-citations')).toContainText('复测：断电')
    await page.setViewportSize({ width: 1440, height: 1080 })
    await capture('auto-knowledge')
    await page.setViewportSize({ width: 390, height: 844 })
    await capture('auto-mobile')
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.getByLabel('搜索知识库').fill('运行内存')
    await expect(page.locator('.kb-page .source-row')).toHaveCount(1)
    await page.reload()
    await expect(page.locator('.kb-count')).toHaveText('已提炼 3 / 3')
    await click('增量构建')
    await expect(page.getByText('已请求增量构建')).toBeVisible()
    await page.goto(url + '#model-settings')
    await expect(button('高')).toHaveAttribute('aria-pressed', 'true')
    await click('自定义')
    const effort = page.getByRole('textbox', { name: '自定义思考强度' })
    await expect(button('测试连接')).toBeDisabled()
    await effort.fill('   ')
    await expect(button('保存设置')).toBeDisabled()
    await effort.fill(' xhigh ')
    await click('低')
    await expect(effort).toHaveCount(0)
    await click('自定义')
    await expect(effort).toHaveValue(' xhigh ')
    await click('测试连接')
    await expect(page.getByText(/连接成功/)).toBeVisible()
    expect(JSON.parse(queries.at(-1)!).reasoning_effort).toBe('xhigh')
    await click('保存设置')
    await expect(page.getByText('模型设置已保存')).toBeVisible()
    await page.reload()
    await expect(button('自定义')).toHaveAttribute('aria-pressed', 'true')
    await expect(effort).toHaveValue('xhigh')
    await capture('custom-effort')
    await page.setViewportSize({ width: 390, height: 844 })
    await capture('custom-effort-mobile')
    await click('跟随模型')
    await click('撤销修改')
    await expect(effort).toHaveValue('xhigh')
  } finally {
    provider.close()
    await server.close()
  }
})
