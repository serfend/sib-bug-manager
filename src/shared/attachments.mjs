export const attachmentKindHeader = 'X-Sib-Attachment-Kind'
export const generalAttachment = 'general'
export const currentOutput = 'current-output'
const MB = 1024 * 1024
export const attachmentLimits = { count: 10, file: 5 * MB, total: 20 * MB }

export const attachmentLabel = (kind) => kind === currentOutput ? '电流输出图' : '附件'
export const isAttachmentImage = (type) => type === 'image/png' || type === 'image/jpeg'
