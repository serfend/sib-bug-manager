import { parse } from 'parse5'
import { validDate } from '../../shared/defect-fields.mjs'

export const noticeIndex = 'https://www.gov.cn/zhengce/zuixin/ZUIXINZHENGCE.json'
const noticeTitle = year => '国务院办公厅关于' + year + '年部分节假日安排的通知'
const official = /^https:\/\/www\.gov\.cn\/zhengce\/(?:content|zhengceku)\/(?:\d{6}|\d{4}-\d{2}\/\d{2})\/content_\d+\.html?$/
const festivals = ['元旦', '春节', '清明节', '劳动节', '端午节', '中秋节', '国庆节']
const dayMs = 86400000
const dayAt = time => new Date(time).toISOString().slice(0, 10)

function ensure(ok) {
  if (!ok) throw Error('通知内容未通过校验')
}

function days(start, end = start) {
  const span = (Date.parse(end) - Date.parse(start)) / dayMs
  ensure(validDate(start) && validDate(end) && span >= 0 && span < 16)
  return Array.from({ length: span + 1 }, (_, i) => dayAt(Date.parse(start) + i * dayMs))
}

function readDate(text, year, month) {
  const match = /^(?:(\d{4})年)?(?:(\d{1,2})月)?(\d{1,2})日$/.exec(text)
  ensure(match)
  const value = [match[1] || year, match[2] || month, match[3]].map(n => String(n).padStart(2, '0')).join('-')
  ensure(validDate(value))
  return value
}

function article(html) {
  const parts = []
  function visit(node, inside) {
    if (['script', 'style', 'noscript'].includes(node.tagName)) return
    if (inside && node.nodeName === '#text') parts.push(node.value)
    const content = inside || node.attrs?.some(a => a.name === 'id' && a.value === 'UCAP-CONTENT')
    for (const child of node.childNodes ?? []) visit(child, content)
  }
  visit(parse(html), false)
  return parts.join('').normalize('NFKC').replace(/\s/g, '')
}

// Accept only the numbered paragraphs of an annual State Council notice. Fail
// the entire year if a paragraph, a date, or a declared duration is ambiguous.
export function parseNotice(html, year) {
  const body = article(html)
  ensure(body.includes(noticeTitle(year)))
  const text = body.replace(/\([^()]*\)/g, '')
  const headings = [...text.matchAll(/([一二三四五六七八九十])、([^:。]{1,20}):/g)]
  const names = new Set()
  const used = new Set()
  const groups = headings.map(({ index, 0: heading, 1: no, 2: name }, i) => {
    ensure(no === '一二三四五六七'[i])
    for (const part of name.split('、')) {
      ensure(festivals.includes(part) && !names.has(part))
      names.add(part)
    }
    const paragraph = text.slice(index + heading.length, headings[i + 1]?.index)
    const match = /^([0-9年月日]+)(?:至([0-9年月日]+))?放假(?:调休)?(?:,?共?(\d+)天)?(,与周末连休|,不调休)?。/.exec(paragraph)
    ensure(match)
    const start = readDate(match[1], year)
    const end = match[2] ? readDate(match[2], year, start.slice(5, 7)) : start
    let rest = days(start, end)
    if (match[3]) ensure(Number(match[3]) === rest.length)
    if (match[4] === ',与周末连休') {
      const weekday = new Date(start).getUTCDay()
      ensure(weekday === 1 || weekday === 5)
      rest = weekday === 1 ? days(dayAt(Date.parse(start) - 2 * dayMs), start) :
        days(start, dayAt(Date.parse(start) + 2 * dayMs))
    }
    const tail = paragraph.slice(match[0].length)
    const shifts = /^([0-9年月日、]+)上班。/.exec(tail)
    const work = shifts ? shifts[1].split('、').map(value => readDate(value, year)) : []
    ensure(!/上班|放假|\d+月\d+日.*补班/.test(tail.slice(shifts?.[0].length ?? 0).split(/节假日期间|鼓励/)[0]))
    for (const day of [...rest, ...work]) {
      ensure(!used.has(day) && day >= (year - 1) + '-12-20' && day <= year + '-12-31')
      used.add(day)
    }
    ensure(rest.some(day => day.startsWith(year + '-')))
    return { name, rest, work }
  })
  ensure(names.size === festivals.length)
  return groups
}

async function download(url, request, signal) {
  const response = await request(url, { redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]) })
  if (!response.ok || !response.body) throw Error('中国政府网暂时不可用')
  const chunks = []
  let size = 0
  for await (const bytes of response.body) {
    size += bytes.length
    if (size > 2 * 1024 * 1024) throw Error('通知内容过大')
    chunks.push(bytes)
  }
  return Buffer.concat(chunks).toString('utf8')
}

export async function loadNotices(years, request = fetch, signal = new AbortController().signal) {
  const index = JSON.parse(await download(noticeIndex, request, signal))
  ensure(Array.isArray(index) && index.some(row => row.TITLE?.includes('部分节假日安排的通知')))
  const result = {}
  for (const year of years) {
    const row = index.find(item => item.TITLE === noticeTitle(year))
    if (!row) { result[year] = { missing: true }; continue }
    try {
      const { URL: url, DOCRELPUBTIME: published } = row
      ensure(typeof url === 'string' && official.test(url) && validDate(published))
      const groups = parseNotice(await download(url, request, signal), year)
      result[year] = { notice: { url, published, groups } }
    } catch {
      result[year] = { error: '通知下载或校验失败' }
    }
  }
  return result
}

// Offline baseline, derived from the linked annual notices. Synced copies take precedence.
export function bundledNotices() {
  function notice(year, published, id, rows) {
    const url = 'https://www.gov.cn/zhengce/content/' + published.slice(0, 7).replace('-', '') + '/content_' + id + '.htm'
    const date = md => year + '-' + md
    const groups = rows.map(([name, start, end, ...work]) => ({
      name, rest: days(date(start), date(end || start)), work: work.map(date),
    }))
    return { url, published, groups }
  }
  return {
    2025: notice(2025, '2024-11-12', 6986382, [
      ['元旦', '01-01'], ['春节', '01-28', '02-04', '01-26', '02-08'], ['清明节', '04-04', '04-06'],
      ['劳动节', '05-01', '05-05', '04-27'], ['端午节', '05-31', '06-02'], ['国庆节、中秋节', '10-01', '10-08', '09-28', '10-11'],
    ]),
    2026: notice(2026, '2025-11-04', 7047090, [
      ['元旦', '01-01', '01-03', '01-04'], ['春节', '02-15', '02-23', '02-14', '02-28'],
      ['清明节', '04-04', '04-06'], ['劳动节', '05-01', '05-05', '05-09'], ['端午节', '06-19', '06-21'],
      ['中秋节', '09-25', '09-27'], ['国庆节', '10-01', '10-07', '09-20', '10-10'],
    ]),
    2027: notice(2027, '2026-11-05', 7085101, [
      ['元旦', '01-01', '01-03'], ['春节', '02-05', '02-13', '01-31', '02-14'],
      ['清明节', '04-03', '04-05'], ['劳动节', '05-01', '05-05', '05-08'], ['端午节', '06-09'],
      ['中秋节', '09-15'], ['国庆节', '10-01', '10-07', '09-26', '10-09'],
    ]),
  }
}
