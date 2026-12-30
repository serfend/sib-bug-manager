// @ts-check
/** @import { LibraryVersion, Member, Project, TestDataFile, TestDataModule } from './workspace-types.js' */
import { canWriteBaselines, canWriteTests, libraryAccess } from './permissions.mjs'

export const testDataBytes = 4 * 1024 * 1024
export const testDataLimit = 2000
export const testDataLabels = { library: '用例库', plans: '测试计划', baselines: '基线评审' }

/** @param {Member} actor @param {Project} project */
export function canImportBaseline(actor, project) {
  return canWriteTests(actor, project.id) && canWriteBaselines(actor, project.id) &&
    (project.libraryAccess ?? libraryAccess(actor, project)) === 'maintain'
}

/** @type {LibraryVersion[]} */
const examples = [
  {
    code: 'DEMO-A01', title: '添加商品后购物车数量同步', module: '商城/购物车',
    importance: 1, caseType: '功能测试', automated: true, precondition: '已登录，购物车为空，商品有库存。',
    steps: [
      { description: '在商品详情页加入购物车', expected: '购物车角标显示 1' },
      { description: '进入购物车，将数量改为 2', expected: '数量为 2，小计等于商品单价的两倍' },
    ], notes: '同时核对购物车角标与结算栏数量。',
  },
  {
    code: 'DEMO-A02', title: '超出库存时限制购买数量', module: '商城/购物车',
    importance: 2, caseType: '功能测试', automated: false, precondition: '商品仅剩 2 件，购物车已添加 2 件。',
    steps: [
      { description: '尝试再加一件', expected: '提示库存不足，数量仍为 2' },
      { description: '将数量减为 1', expected: '数量和小计同步更新，可继续结算' },
    ], notes: '',
  },
  {
    code: 'DEMO-B01', title: '满减券在门槛金额生效', module: '商城/订单结算',
    importance: 1, caseType: '功能测试', automated: false, precondition: '持有一张满 100 减 10 的有效优惠券，订单免运费。',
    steps: [
      { description: '选择总额为 100 元的商品并结算', expected: '满减券可选' },
      { description: '选中优惠券', expected: '优惠金额 10 元，应付金额 90 元' },
    ], notes: '边界值：商品总额恰好等于使用门槛。',
  },
  {
    code: 'DEMO-B02', title: '重复提交只生成一笔订单', module: '商城/订单结算',
    importance: 0, caseType: '接口测试', automated: true, precondition: '已生成待提交订单，库存充足。',
    steps: [
      { description: '使用相同请求编号连续提交两次订单', expected: '两次返回相同的订单号' },
      { description: '查询订单列表与商品库存', expected: '仅新增一笔订单，库存只扣减一次' },
    ], notes: '',
  },
].map((item, index) => ({ ...item, id: index + 1, version: 1, updated: 0, author: 0, maintainer: 0 }))

/** @param {TestDataModule} scope @returns {TestDataFile} */
export function testExample(scope) {
  const header = /** @type {const} */ ({ format: 'sibtrack.test-data', version: 1 })
  const planName = '【示例】商城下单回归'
  if (scope === 'library') return { ...header, module: scope, items: examples }
  if (scope === 'plans') return { ...header, module: scope, items: [{
    id: 1, name: planName, rev: 1,
    cases: examples.map(({ id, code, title, module, importance }) => ({
      id, code, title, module, priority: importance, result: 0,
    })),
  }] }
  return { ...header, module: scope, items: [{
    id: 1, name: '【示例】商城核心流程', planName, planId: 1, rev: 1, owner: 0, reviewer: 0,
    created: 0, decisions: [], items: examples,
    description: '覆盖购物车数量、库存边界、优惠金额与重复提交，重点核对结算金额和库存变化。',
  }] }
}
