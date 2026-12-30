// @ts-check
/** @import { ChatAttachment, ChatMessage, ForwardItem } from '../../shared/chat-types.js' */
import { chatFiles, chatLimits, chatPreview, messageSelectionLimit } from '../../shared/chat-content.mjs'
import { issueKey } from '../../shared/workspace.mjs'
import { check } from './workspace-rules.mjs'

const maxDepth = 10

export const forwardTable = `
  CREATE TABLE IF NOT EXISTS chat_forwards (
    message bigint PRIMARY KEY REFERENCES chat_messages(id) ON DELETE CASCADE,
    preview text NOT NULL, content text NOT NULL
  );`

/** @param {{message: ChatMessage, content?: string}[]} sources */
export function prepareForward(sources) {
  /** @type {{source:number, original:number, position:number}[]} */
  const copies = []
  let bytes = 0, messages = 0
  // All descendants use the enclosing message's file namespace. Remap their
  // positions together so two records with a file #1 cannot alias each other.
  /** @param {number} source @param {ForwardItem} item @param {number} depth @returns {ForwardItem} */
  function copyItem(source, item, depth) {
    if (item.forward) {
      check(depth < maxDepth, '合并转发最多支持 ' + maxDepth + ' 层聊天记录')
      const items = item.forward.items.map(child => copyItem(source, child, depth + 1))
      return { ...item, forward: { ...item.forward, items } }
    }
    messages++
    check(messages <= messageSelectionLimit, '合并转发各层合计最多 ' + messageSelectionLimit + ' 条原始消息，请分批转发')
    const attachments = item.attachments?.map(file => {
      bytes += file.size
      check(bytes <= chatLimits.bytes && copies.length < messageSelectionLimit, '合并转发最多包含 100 个附件，合计不超过 10 MiB')
      const position = copies.length + 1
      copies.push({ source, original: file.position, position })
      return { ...file, position }
    })
    return { ...item, attachments }
  }
  const items = sources.map(({ message, content }) => {
    const { id, created, sender, text, markdown, issue, page, card, file } = message
    if (content) {
      check(message.forward, '原聊天记录不可用', 404)
      const forward = { ...message.forward, items: JSON.parse(content) }
      return copyItem(id, { sender, created, text, forward }, 1)
    }
    // Exclude unselected quotes, private settings, live invitations and source identifiers.
    /** @type {ChatAttachment[]} */
    const attachments = [...(chatFiles(message) ?? [])]
    if (file) attachments.unshift({ ...file, position: 0, offset: 0, width: 0, height: 0 })
    return copyItem(id, { sender, created, text, markdown, issue, page, card,
      attachments: attachments.length ? attachments : undefined }, 1)
  })
  const lines = items.slice(0, 3).map(item => ({
    sender: item.sender,
    text: [item.issue && issueKey(item.issue), chatPreview(item.text, item.attachments, item.page, item.card, item.forward)]
      .filter(Boolean).join(' ').replace(/\s+/g, ' ').slice(0, 100),
  }))
  return { items, copies, preview: { count: items.length, lines } }
}
