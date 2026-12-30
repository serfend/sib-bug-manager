import { Fragment, useContext, type ReactNode } from 'react'
import { marked, type MarkedToken, type Token, type Tokens } from 'marked'
import { chatParts } from '../../../../shared/chat-content.mjs'
import { mentionRanges } from '../../../../shared/mentions.mjs'
import { MentionNames } from './member-actions'

type Props<T> = {
  text: string
  attachments?: T[]
  markdown?: boolean
  highlight?: string
  media: (item: T, compact: boolean) => ReactNode
}

function mention(text: string, names: string[]) {
  const result: ReactNode[] = []
  let offset = 0
  for (const { start, end } of mentionRanges(text, names)) {
    result.push(text.slice(offset, start), <mark key={start} className="chat-mention">{text.slice(start, end)}</mark>)
    offset = end
  }
  return offset ? [...result, text.slice(offset)] : text
}

function formatted(tokens: Token[]): boolean {
  return tokens.some((token) => {
    if (token.type === 'paragraph' || token.type === 'text') return !!token.tokens && formatted(token.tokens)
    if (token.type === 'code' && token.codeBlockStyle === 'indented') return false
    return !['space', 'br', 'html', 'def'].includes(token.type)
  })
}

// Parse the complete source so that lists, emphasis and quotes can span files.
// Use an absent character as a temporary slot, never an HTML or URL placeholder.
function markdownBody(parts: ReactNode[], text: string, highlight: string[]) {
  let slot = 0xe000
  while (text.includes(String.fromCharCode(slot))) slot++
  const marker = String.fromCharCode(slot)
  const media = parts.filter((part) => typeof part !== 'string')
  const source = parts.map((part) => typeof part === 'string' ? part : marker).join('')
  const tokens = marked.lexer(source, { gfm: true, breaks: true })
  if (!formatted(tokens)) return null
  let cursor = 0
  function literal(value: string, mark = false) {
    return value.split(marker).map((piece, i, pieces) => {
      const label = i > 0 && i + 1 < pieces.length && piece.trim().length <= 12
      const content = mark ? mention(piece, highlight) : piece
      return <Fragment key={i}>{i > 0 && media[cursor++]}
        {label ? <span className="thread-label">{content}</span> : content}</Fragment>
    })
  }
  function render(list: Token[]): ReactNode {
    return list.map((token, i) => <Fragment key={i}>{node(token as MarkedToken)}</Fragment>)
  }
  function cells(row: Tokens.TableCell[]) {
    return row.map((cell, i) => {
      const Cell = cell.header ? 'th' : 'td'
      return <Cell key={i} style={{ textAlign: cell.align ?? undefined }}>{render(cell.tokens)}</Cell>
    })
  }
  // Render only known tokens through React. Raw HTML remains literal and no
  // remote image is fetched when a conversation is opened.
  function node(token: MarkedToken): ReactNode {
    switch (token.type) {
      case 'paragraph': return <p>{render(token.tokens)}</p>
      case 'text': return token.tokens ? render(token.tokens) : literal(token.text, true)
      case 'escape': return literal(token.text)
      case 'strong': return <strong>{render(token.tokens)}</strong>
      case 'em': return <em>{render(token.tokens)}</em>
      case 'del': return <del>{render(token.tokens)}</del>
      case 'br': return <br />
      case 'hr': return <hr />
      case 'space': return <span className="chat-gap">{token.raw.replace(/^\n/, '')}</span>
      case 'heading': return <div role="heading" aria-level={token.depth}>{render(token.tokens)}</div>
      case 'blockquote': return <blockquote>{render(token.tokens)}</blockquote>
      case 'code': return <pre><code>{literal(token.text)}</code></pre>
      case 'codespan': return <code>{literal(token.text)}</code>
      case 'list': {
        const items = token.items.map((item, i) => <li key={i}>{render(item.tokens)}</li>)
        return token.ordered ? <ol start={token.start || 1}>{items}</ol> : <ul>{items}</ul>
      }
      case 'checkbox': return <input type="checkbox" checked={token.checked} disabled />
      case 'table': return <div className="chat-table"><table>
        <thead><tr>{cells(token.header)}</tr></thead>
        <tbody>{token.rows.map((row, i) => <tr key={i}>{cells(row)}</tr>)}</tbody>
      </table></div>
      case 'link':
      case 'image':
        if (token.raw.includes(marker) || !/^https?:\/\//i.test(token.href)) return literal(token.raw)
        return <a href={token.href} rel="noopener noreferrer" target="_blank" title={token.href}>
          {token.type === 'image' ? token.text || token.href : render(token.tokens)}
        </a>
      case 'def': return null
      default: return literal(token.raw)
    }
  }
  const output = render(tokens)
  // A syntax construct such as a reference definition may consume a slot.
  return cursor === media.length ? <div className="thread-markdown" dir="auto">{output}</div> : null
}

export function ThreadBody<T extends { offset: number }>({
  text, attachments, markdown, highlight: fallback, media,
}: Props<T>) {
  const names = useContext(MentionNames)
  const highlight = names.length || !fallback ? names : [fallback]
  if (!text && !attachments?.length) return null
  if (!text && attachments?.length === 1) return media(attachments[0], false)
  const parts = chatParts(text, attachments).map((part, index, parts) => {
    if (typeof part === 'string') return part
    const before = parts[index - 1], after = parts[index + 1]
    const ownLine = (!before || typeof before === 'string' && before.endsWith('\n')) &&
      (!after || typeof after === 'string' && after.startsWith('\n'))
    return <Fragment key={index}>{media(part, !ownLine)}</Fragment>
  })
  if (markdown && text) {
    try {
      const content = markdownBody(parts, text, highlight)
      if (content) return content
    } catch { /* Unparseable input still displays as the original message. */ }
  }
  const trailing = text.endsWith('\n') && attachments?.at(-1)?.offset !== text.length
  return <p dir="auto" data-trailing={trailing}>{parts.map((part, i) => {
    if (typeof part !== 'string') return part
    const label = parts[i - 1] && parts[i + 1] && !part.includes('\n') && part.trim().length <= 12
    return label ? <span key={i} className="thread-label">{mention(part, highlight)}</span> :
      <Fragment key={i}>{mention(part, highlight)}</Fragment>
  })}</p>
}
