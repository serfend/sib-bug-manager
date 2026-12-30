// @ts-check
import { marked } from 'marked'
import { parseFragment } from 'parse5'

/** @typedef {'text' | 'markdown' | 'html'} MailFormat */
/** @typedef {{text: string, html?: string}} MailContent */
/** @typedef {import('parse5').DefaultTreeAdapterTypes.ChildNode} HtmlNode */

export const mailFormats = /** @type {const} */ (['text', 'markdown', 'html'])

/** @param {string} text */
function escape(text) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

/** @param {string} value */
function webUrl(value) {
  if (!/^https?:\/\//i.test(value) || /[\s{}\\]/.test(value)) return ''
  try {
    const url = new URL(value)
    return url.username || url.password ? '' : url.href
  } catch { return '' }
}

const allowed = new Set(('p div span strong b em i u s del mark small sup sub br hr a code pre blockquote ' +
  'h1 h2 h3 h4 h5 h6 ul ol li table caption thead tbody tfoot tr th td').split(' '))
const discard = new Set('script style title iframe object embed template svg math noscript textarea select button video audio'.split(' '))
const blocks = new Set('p div pre blockquote h1 h2 h3 h4 h5 h6 ul ol li table caption tr'.split(' '))
const cellStyle = 'padding:5px 9px;border:1px solid #dce2eb;text-align:left'
/** @type {Record<string,string>} */
const styles = {
  p: 'margin:0 0 10px', h1: 'font-size:21px;margin:0 0 12px', h2: 'font-size:18px;margin:0 0 10px',
  h3: 'font-size:16px;margin:0 0 8px', a: 'color:#245bd6;text-decoration:underline',
  blockquote: 'margin:10px 0;padding:6px 12px;border-left:3px solid #83a9ee;background-color:#f4f7fc',
  ul: 'margin:8px 0;padding-left:22px', ol: 'margin:8px 0;padding-left:22px',
  pre: 'white-space:pre-wrap;padding:10px;background-color:#f5f7fa',
  code: 'font-family:monospace;background-color:#f5f7fa',
  table: 'border-collapse:collapse;margin:10px 0', th: cellStyle + ';background-color:#f5f7fa', td: cellStyle,
  hr: 'margin:14px 0;border:0;border-top:1px solid #e1e6ee',
}

// Reconstruct only simple presentation values. Never pass through raw CSS,
// selectors, URLs, positioning or arbitrary attributes into either preview or mail.
/** @param {string} source */
function inlineStyles(source) {
  const result = []
  for (const pair of source.split(';')) {
    const [name, value, extra] = pair.toLowerCase().split(':').map(part => part.trim())
    if (!value || extra !== undefined) continue
    if ((['color', 'background-color', 'border-color'].includes(name) && /^(?:#[a-f\d]{3,8}|[a-z]{3,20})$/.test(value)) ||
      (name === 'font-weight' && /^(?:[1-9]00|bold|normal)$/.test(value)) ||
      (name === 'font-size' && /^(?:[89]|[1-3]\d|4[0-8])px$/.test(value)) ||
      (name === 'text-align' && /^(left|right|center|justify)$/.test(value)) ||
      (name === 'text-decoration' && /^(underline|line-through|none)$/.test(value)) ||
      (name === 'border' && /^[0-9]px (solid|dashed|dotted) #[a-f\d]{3,8}$/.test(value)) ||
      (['margin', 'padding', 'border-radius'].includes(name) && /^(?:0|\d{1,2}px)(?: (?:0|\d{1,2}px)){0,3}$/.test(value))) {
      result.push(name + ':' + value)
    }
  }
  return result
}

/** @param {string} text */
export function plainHtml(text) {
  return '<div>' + escape(text).replaceAll('\n', '<br>') + '</div>'
}

/** @param {string} href */
export function issueLinkHtml(href) {
  const url = webUrl(href)
  return url ? '<p style="margin:14px 0 0"><a style="' + styles.a + '" href="' + escape(url) + '">查看缺陷</a></p>' : ''
}

/**
 * Both formats go through the same HTML parser. Variables are substituted only
 * in text nodes, after parsing, so even Markdown punctuation stays literal.
 * @param {string} source @param {MailFormat} format @param {(text:string) => string} [fill]
 * @returns {MailContent}
 */
export function mailContent(source, format, fill = text => text) {
  if (format === 'text') return { text: fill(source) }
  const html = format === 'markdown' ? marked.parse(source, { async: false, gfm: true, breaks: true }) : source
  const tree = parseFragment(html)
  /** @param {HtmlNode[]} nodes @param {number} depth @param {boolean} [pre] */
  function visit(nodes, depth, pre = false) {
    if (depth > 40) throw Error('模板嵌套过深')
    let markup = '', text = ''
    for (const node of nodes) {
      if ('value' in node) {
        const value = fill(node.value)
        markup += escape(value)
        if (pre || value.trim() || !value.includes('\n')) text += pre ? value : value.replace(/[\t\n\r ]+/g, ' ')
        continue
      }
      if (!('tagName' in node) || node.namespaceURI !== 'http://www.w3.org/1999/xhtml') continue
      const tag = node.tagName
      if (discard.has(tag)) continue
      if (tag === 'br' || tag === 'hr') {
        markup += tag === 'br' ? '<br>' : '<hr style="' + styles.hr + '">'
        text += '\n'
        continue
      }
      const content = visit(node.childNodes, depth + 1, pre || tag === 'pre')
      const href = tag === 'a' ? webUrl(node.attrs.find(a => a.name === 'href')?.value ?? '') : ''
      if (!allowed.has(tag) || (tag === 'a' && !href)) {
        markup += content.markup
        text += content.text
        continue
      }
      const css = [styles[tag], ...inlineStyles(node.attrs.find(a => a.name === 'style')?.value ?? '')].filter(Boolean).join(';')
      const attr = (href ? ' href="' + escape(href) + '"' : '') + (css ? ' style="' + css + '"' : '')
      markup += '<' + tag + attr + '>' + content.markup + '</' + tag + '>'
      if (blocks.has(tag) && text && !text.endsWith('\n')) text += '\n'
      if (tag === 'li') text += '- '
      text += content.text
      if (href && content.text.trim() !== href) text += ' (' + href + ')'
      if (tag === 'td' || tag === 'th') text += '\t'
      if (blocks.has(tag) && !text.endsWith('\n')) text += '\n'
    }
    return { markup, text }
  }
  const result = visit(tree.childNodes, 0)
  return { text: result.text.replace(/[ \t]*\n[ \t]*/g, '\n').replace(/\n{3,}/g, '\n\n').trim(), html: result.markup }
}
