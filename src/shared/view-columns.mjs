// @ts-check
import { defectLabels, gsxFields } from './defect-fields.mjs'

const base = {
  id: '编号', title: '缺陷标题', priority: '优先级', state: '状态', module: '所属模块', source: '缺陷来源',
  owner: '负责人', updated: '更新时间',
}
const legacyLabels = {
  ...base, created: '创建时间', reporter: '创建人', version: '版本', environment: '环境', tags: '标签',
  productModel: '产品型号', sampleChanged: '样品是否变更', sampleVerification: '验证类型',
  description: '描述', followers: '关注人', plan: '所属计划', caseCode: '用例编号', ...defectLabels,
}
export const columnLabels = { ...legacyLabels, ...gsxFields }
/** @typedef {keyof typeof columnLabels} Column */
export const baseKeys = /** @type {(keyof typeof base)[]} */ (Object.keys(base))
export const gsxKeys = /** @type {(keyof typeof gsxFields)[]} */ (Object.keys(gsxFields))
export const optionalColumn = (/** @type {Column} */ key) => !Object.hasOwn(base, key)
/** @param {Column[]} sortKeys */
function layout(sortKeys) {
  return {
    sortKeys, extraKeys: sortKeys.filter(optionalColumn),
    planHidden: sortKeys.filter((k) => !['id', 'title', 'state', 'owner', 'created'].includes(k)),
  }
}
// Keep the exact legacy column order valid for existing personal views.
const legacy = layout(/** @type {Column[]} */ (Object.keys(legacyLabels)))
const gsx = layout([...legacy.sortKeys, ...gsxKeys])
export const { sortKeys, extraKeys, planHidden } = legacy
export const columnsFor = (/** @type {'gsx' | undefined} */ profile = undefined) => profile === 'gsx' ? gsx : legacy
export const planPinned = /** @type {Column[]} */ (['id', 'title'])
export const scopes = /** @type {const} */ (['全部', '编号', '标题'])
export const defaultAsc = (/** @type {Column} */ key) => key !== 'updated' && key !== 'created'
