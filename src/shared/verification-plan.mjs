// @ts-check
export const planFields = /** @type {const} */ ([
  { key: 'name', label: '方案名称', max: 120, required: true, kind: 'text', group: 'basic' },
  { key: 'faultGroup', label: '1.1 故障大类', max: 120, required: false, kind: 'text', group: 'problem' },
  { key: 'faultDetail', label: '1.1.1 故障小类', max: 120, required: false, kind: 'text', group: 'problem' },
  { key: 'description', label: '1.2 问题详细描述（含复现步骤、预期结果、实际结果）',
    max: 8000, required: false, kind: 'multiline', group: 'problem' },
  { key: 'evidence', label: '1.3 截图或视频', max: 2048, required: false, kind: 'media', group: 'problem' },
  { key: 'cause', label: '2.1 验证相关部门初步定位原因', max: 2000, required: false, kind: 'multiline', group: 'analysis' },
  { key: 'module', label: '2.2 问题所属模块', max: 120, required: false, kind: 'select', group: 'analysis' },
  { key: 'issueType', label: '2.3 问题类型', max: 120, required: false, kind: 'select', group: 'analysis' },
  { key: 'mainline', label: '主线方案是否出现', max: 12, required: false, kind: 'choice', group: 'verification' },
  { key: 'stage', label: '3.1 问题发现阶段', max: 120, required: false, kind: 'select', group: 'verification' },
  { key: 'steps', label: '验证步骤', max: 5000, required: true, kind: 'multiline', group: 'verification' },
  { key: 'expected', label: '预期结果', max: 2000, required: false, kind: 'multiline', group: 'verification' },
  { key: 'conclusion', label: '实际结论', max: 2000, required: false, kind: 'multiline', group: 'verification' },
])

export const mainlineChoices = ['是', '否', '待确认']
export const discoveryStages = ['需求评审', '开发自测', '集成测试', '系统测试', '回归测试', '样品验证', '验收测试', '试产', '量产', '用户反馈', '其他']

// Attachment IDs are resolved against the current issue, never against an arbitrary API path.
/** @param {string} value */
export function planScreenshot(value) {
  const id = /^attachment:([1-9]\d*)$/.exec(value)?.[1]
  return id && Number.isSafeInteger(Number(id)) ? Number(id) : undefined
}

/** @param {string} value */
export function isMediaLink(value) {
  if (!/^https?:\/\//i.test(value) || /[\s\\]/.test(value) || !URL.canParse(value)) return false
  const url = new URL(value)
  return !url.username && !url.password
}

// Only archivePlan advances this counter. Locked issue writers omit prior events.
/** @param {{ planVersion?: number }} issue */
export function hasSubmittedPlan({ planVersion }) {
  return Number.isSafeInteger(planVersion) && (planVersion ?? 0) > 0
}
