// @ts-check
/** @import { ChatMessage, ChatAttachment } from './chat-types.js' */
import { isAttachmentImage } from './attachments.mjs'
import { pageTitle } from './menu-catalog.mjs'

export const chatLimits = { text: 4000, images: 9, attachments: 10, bytes: 10 * 1024 * 1024 }
export const messageSelectionLimit = 100
export const recallWindow = 120000
export const chatPageKeys = [
  '项目概览', '缺陷管理', '设计变更管理', '客诉管理', '转接预设',
  '测试计划', '测试评审', '用例库', '基线评审', '版本管理', '统计分析', '响应效率', '团队成员',
]
/** @param {string} name */
export const inlineImage = (name) => /\.(png|jpe?g)$/i.test(name)

/** @param {Pick<ChatMessage, 'images'|'files'>} message */
export function chatFiles({ images, files }) {
  if (!files) return images
  if (!images) return files
  return [...images, ...files].sort((a, b) => a.position - b.position)
}

// Offsets are UTF-16 positions in the LF-normalized plain text. Adjacent
// attachments share an offset and keep their order in the array.
/** @template {{offset: number}} T @param {string} text @param {T[]} [attachments] */
export function chatParts(text, attachments = []) {
  /** @type {(string | T)[]} */
  const parts = []
  let start = 0
  for (const item of attachments) {
    if (item.offset > start) parts.push(text.slice(start, item.offset))
    parts.push(item)
    start = item.offset
  }
  if (start < text.length) parts.push(text.slice(start))
  return parts
}

/** @param {string} text @param {ChatAttachment[]} [attachments] @param {string} [page] */
export function chatPreview(text, attachments, page) {
  const body = chatParts(text, attachments).map((part) => typeof part === 'string'
    ? part : isAttachmentImage(part.type) ? '[图片]' : '[文件] ' + part.name).join('')
  return page ? '[界面] ' + pageTitle(page) + (body ? ' ' + body : '') : body
}
