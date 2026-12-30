import assert from 'node:assert/strict'
import test from 'node:test'
import { mailContent } from '../../shared/mail-content.mjs'
import { codeMail, defaultPolicies, reminderMail, sampleMail, validPolicies } from '../../shared/mail-policies.mjs'

function settings() {
  return { policies: structuredClone(defaultPolicies), senderName: '研发中心', origin: 'https://team.example.org' }
}

test('legacy text remains literal and rich format validation is scene-specific', () => {
  const config = settings()
  const item = config.policies.assigned
  item.body = '**加粗** <b>{{发件人}}</b>'
  assert.deepEqual(sampleMail('assigned', config), {
    subject: 'SibTrack · SIB-42 已指派给你',
    text: '**加粗** <b>研发中心</b>\n\n查看缺陷：https://team.example.org/team#42',
  })
  for (const format of ['markdown', 'html', 'text']) {
    item.format = format
    assert.ok(validPolicies(config.policies))
  }
  for (const format of ['rtf', '', null, ['html']]) {
    item.format = format
    assert.equal(validPolicies(config.policies), false)
  }
  item.format = 'html'
  for (const body of ['<div></div>', '<script>ignored</script>', '<p>{{原状态}}</p>', 'x'.repeat(6001),
    '<div>'.repeat(42) + 'deep' + '</div>'.repeat(42)]) {
    item.body = body
    assert.equal(validPolicies(config.policies), false)
  }
})

test('Markdown renders headings, lists, links, tables and text without interpreting inserted values', () => {
  const config = settings()
  config.senderName = '<b>A & B</b> **文本**'
  Object.assign(config.policies.status, {
    format: 'markdown', subject: '{{缺陷编号}} 通知',
    body: '## {{缺陷编号}}\n\n- **{{新状态}}**\n- {{发件人}}\n\n[帮助](https://help.example.org/docs)\n\n|原状态|新状态|\n|---|---|\n|{{原状态}}|{{新状态}}|',
  })
  const { subject, text, html } = sampleMail('status', config)
  assert.equal(subject, 'SIB-42 通知')
  assert.match(html, /<h2[^>]*>SIB-42<\/h2>/)
  assert.match(html, /<li><strong>处理中<\/strong><\/li>/)
  assert.match(html, /&lt;b&gt;A &amp; B&lt;\/b&gt; \*\*文本\*\*/)
  assert.match(html, /<table[^>]*>/)
  assert.match(text, /帮助 \(https:\/\/help.example.org\/docs\)/)
  assert.doesNotMatch(text, /##|\*\*处理中|<table/)
  assert.match(html, /href="https:\/\/team.example.org\/team#42"/)
})

test('HTML and raw Markdown HTML use a restricted presentation vocabulary', () => {
  const source = '<h2 onclick="bad()" style="color: #2563eb; background-image:url(https://example.org); position:fixed">标题</h2>' +
    '<script>alert(1)</script><style>p{color:red}</style><a href="javascript:void(0)">说明</a>' +
    '<iframe src="https://example.org"></iframe><img src="https://example.org/a"><svg><title>ignore</title></svg>' +
    '<a href="https://help.example.org/?a=2&amp;b=3">帮助</a>'
  for (const format of ['html', 'markdown']) {
    const { html, text } = mailContent(source, format)
    assert.match(html, /color:#2563eb/)
    assert.match(html, /href="https:\/\/help.example.org\/\?a=2&amp;b=3"/)
    assert.doesNotMatch(html, /onclick|javascript|<script|<style|<iframe|<img|<svg|url\(|position:/i)
    assert.doesNotMatch(text, /alert|ignore|javascript|onclick|<h2/)
    assert.match(text, /标题/)
  }
})

test('combined text and HTML reminders preserve both bodies with one issue link', () => {
  const config = settings()
  config.policies.assigned.body = '请处理 <{{缺陷编号}}>'
  Object.assign(config.policies.status, { format: 'html', body: '<p>{{原状态}} → <b>{{新状态}}</b></p>' })
  const { text, html } = reminderMail(['assigned', 'status'], config, { id: 3, from: '待处理', to: '处理中' })
  assert.match(html, /请处理 &lt;SIB-3&gt;.*<b>处理中<\/b>/)
  assert.equal(html.match(/team#3/g).length, 1)
  assert.equal(text, '请处理 <SIB-3>\n\n待处理 → 处理中\n\n查看缺陷：https://team.example.org/team#3')
})

test('rich account signatures preserve the fixed code, expiry and warning in both alternatives', () => {
  const config = settings()
  for (const scene of ['verify', 'login']) {
    const template = config.policies[scene]
    template.format = 'markdown'
    template.body = '**{{发件人}}**'
    const { html, text } = codeMail(scene, '012345', config)
    for (const value of [html, text]) {
      assert.equal(value.match(/012345/g).length, 1)
      assert.ok(value.includes((scene === 'login' ? 5 : 10) + ' 分钟内有效'))
      assert.match(value, /若非本人操作/)
    }
    assert.match(html, /<strong>研发中心<\/strong>/)
    assert.ok(text.endsWith('研发中心'))
    template.body = '<b>{{验证码}}</b>'
    assert.equal(validPolicies(config.policies), false)
    template.body = ''
  }
})
