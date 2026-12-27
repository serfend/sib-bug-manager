// @ts-check
export const planFields = /** @type {const} */ ([
  { key: 'name', label: '方案名称', max: 120, required: true },
  { key: 'steps', label: '验证步骤', max: 5000, required: true },
  { key: 'expected', label: '预期结果', max: 2000, required: false },
  { key: 'conclusion', label: '实际结论', max: 2000, required: false },
])
