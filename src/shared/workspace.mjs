import { canAccept, canCollaborate } from './permissions.mjs'
export { roles } from './permissions.mjs'

export const states = ['待处理', '处理中', '待验证', '已关闭']
export const transitions = [[1], [0, 2], [1, 3], [0]]
export const actions = ['开始处理', '提交验证', '验证通过', '重新打开']
export const priorities = ['紧急', '高', '中', '低']
export const modules = [
  '订单管理',
  '用户中心',
  '支付系统',
  '商品管理',
  '购物车',
  '营销活动',
  '数据报表',
  '系统设置',
]
export const versions = ['v2.5.0', 'v2.4.1', 'v2.4.0']
export const environments = ['生产环境', '测试环境', '预发布环境', '开发环境']
export const tags = ['线上问题', '前端', '后端', '移动端', '性能', '兼容性']
export const issueKey = (id) => 'SIB-' + id
export const canMove = (issue, state, user) =>
  canCollaborate(user) &&
  transitions[issue.state].includes(state) &&
  (state !== 3 || canAccept(user, issue))
