export const attachmentKindHeader = 'X-Sib-Attachment-Kind'
export const generalAttachment = 'general'
export const currentOutput = 'current-output'

export const attachmentLabel = (kind) => kind === currentOutput ? '电流输出图' : '附件'
export const isAttachmentImage = (type) => type === 'image/png' || type === 'image/jpeg'
