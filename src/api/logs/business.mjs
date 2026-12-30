import { issueKey } from '../../shared/workspace.mjs'
import { isMenuKey } from '../../shared/menu-favorites.mjs'

const actions = {
  'auth/register': ['账号', '注册并登录'],
  'auth/login': ['账号', '登录'],
  'auth/login-code': ['账号', '申请登录验证码'],
  'auth/email-login': ['账号', '邮箱验证码登录'],
  'auth/logout': ['账号', '退出登录'],
  'auth/devices/revoke': ['账号', '下线登录设备'],
  'auth/password': ['账号', '修改密码'],
  'auth/accept': ['成员', '接受邀请'],
  'admin/member': ['成员', '修改成员权限'],
  'admin/invites': ['成员', '创建邀请'],
  'admin/revoke': ['成员', '撤销邀请'],
  'admin/mail': ['系统邮箱', '保存邮箱配置'],
  'admin/mail/test': ['系统邮箱', '发送测试邮件'],
  'admin/model': ['模型设置', '保存模型配置'],
  'admin/model/test': ['模型设置', '测试模型连接'],
  'admin/model/build': ['知识库', '检查收录并重试失败条目'],
  'admin/turn/local': ['远程中继', '配置业务服务器中继'],
  'admin/turn/test': ['远程中继', '检测中继连接'],
  'admin/turn/ssh': ['远程中继', '通过 SSH 部署中继'],
  'admin/turn/agent': ['远程中继', '下载中继 Agent'],
  'admin/turn/activate': ['远程中继', '启用专用中继'],
  'admin/turn/cancel': ['远程中继', '取消待启用节点'],
  'admin/updates/inspect': ['系统更新', '检查更新包'],
  'admin/updates/install': ['系统更新', '提交完整升级'],
  'mail/code': ['个人设置', '发送邮箱验证码'],
  mail: ['个人设置', '保存邮件提醒'],
}

const changes = {
  menu: ['菜单管理', { save: '保存菜单', move: '调整菜单顺序', visibility: '修改菜单显示状态',
    disable: '修改菜单禁用状态', recover: '恢复菜单管理入口',
    delete: '删除菜单', reset: '恢复默认菜单' }],
  project: ['项目', '创建项目'], rename: ['项目', '修改项目设置'],
  tag: ['项目', { save: '保存标签', archive: '归档标签', restore: '恢复标签' }],
  fault: ['项目', { preset: '保存故障预设', removePreset: '删除故障预设', apply: '应用故障预设',
    save: '保存故障分类', remove: '移除故障分类', restore: '恢复故障分类' }],
  version: ['项目', { save: '保存版本', default: '设置默认版本', archive: '归档版本', restore: '恢复版本' }],
  addProductModel: ['项目', '新增产品型号'],
  manageProductModel: ['项目', { edit: '编辑产品型号', rename: '重命名产品型号', remove: '删除产品型号' }],
  create: ['缺陷', '新建缺陷'], comment: ['缺陷', '发表评论'], archivePlan: ['缺陷', '归档验证方案'],
  duplicate: ['缺陷', { merge: '合并重复缺陷', undo: '撤销缺陷合并' }],
  testPlan: ['测试计划', { create: '创建计划', settings: '修改计划设置', copy: '复制计划', rename: '重命名计划',
    saveCase: '保存测试用例', execute: '执行测试用例', bulk: '批量更新用例' }],
  defectSource: ['缺陷来源', { create: '登记来源', edit: '编辑来源' }],
  knowledge: ['知识库', { save: '保存知识条目', remove: '删除知识条目' }],
  testLibrary: ['用例库', { access: '修改用例库权限', save: '保存库用例', plan: '加入测试计划' }],
  baseline: ['测试基线', { freeze: '冻结基线', decide: '评审用例', complete: '完成评审', plan: '生成测试计划' }],
  seen: ['消息', '标记已读'],
}
const viewActions = { home: '设置首页', create: '新建视图', rename: '重命名视图',
  replace: '更新视图', remove: '删除视图', default: '设置默认视图' }
const lookup = (map, key) => typeof key === 'string' && Object.hasOwn(map, key) ? map[key] : undefined
const ref = (label, value) => Number.isSafeInteger(value) && value > 0 ? label + ' #' + value : ''
const join = (...parts) => parts.filter(Boolean).join(' · ')

function change({ kind, action, project, targets, fields, planId, caseId, baselineId, watch, id, member, presetId, projectIds }, result) {
  const scope = ref('项目', kind === 'project' ? result : project)
  if (['comment', 'edit', 'watch', 'duplicate', 'archivePlan', 'create'].includes(kind)) {
    const ids = Array.isArray(targets) ? targets.slice(0, 8).map(t => t?.id) : [result]
    const keys = ids.filter(n => Number.isSafeInteger(n) && n > 0).map(issueKey).join('、')
    const suffix = Array.isArray(targets) && targets.length > 8 ? ' 等 ' + targets.length + ' 项' : ''
    const label = kind === 'watch' ? (watch ? '关注缺陷' : '取消关注') :
      kind !== 'edit' ? changes[kind][1] :
      fields?.state !== undefined ? '变更缺陷状态' :
      fields?.owner !== undefined || fields?.owners !== undefined ? '调整缺陷指派' : '编辑缺陷'
    return ['缺陷', typeof label === 'string' ? label : lookup(label, action) ?? '处理重复缺陷',
      join(scope, keys + suffix)]
  }
  const [source, label] = lookup(changes, kind) ?? ['工作区', '提交更改']
  let target = scope
  if (kind === 'testPlan') target = join(scope, ref('计划', planId ?? result), ref('用例', caseId))
  if (kind === 'defectSource') target = join(scope, ref('来源', id ?? result))
  if (kind === 'knowledge') target = join(scope, ref('知识', id ?? result))
  if (kind === 'testLibrary') target = join(scope, ref('库用例', id ?? (action === 'save' ? result : null)),
    ref('成员', member), ref('计划', planId))
  if (kind === 'baseline') target = join(scope, ref('基线', baselineId ?? result), ref('计划', planId))
  if (kind === 'tag') target = join(scope, ref('标签', id ?? result))
  if (kind === 'version') target = join(scope, ref('版本', id ?? result))
  if (kind === 'fault') target = join(ref('预设', presetId ?? result), action === 'apply' && Array.isArray(projectIds)
    ? projectIds.slice(0, 8).map((value) => ref('项目', value)).join('、') : ref('分类', id))
  return [source, typeof label === 'string' ? label : lookup(label, action) ?? '提交更改', target]
}

// Only allow known actions and typed identifiers. Never serialize a body, URL, header or error here.
export function businessEvent(path, { method, body, sibResult }) {
  const data = body ?? {}
  if (method === 'POST') {
    if (path === 'changes') return change(data, sibResult)
    if (path === 'admin/calendar') {
      const label = lookup({
        sync: sibResult?.error ? '日历同步失败' : sibResult?.missing ? '未找到年度通知' : '同步年度安排',
        automatic: data.enabled ? '开启日历自动同步' : '关闭日历自动同步',
        adjust: data.work ? '设置上班日' : '设置休息日', restore: '恢复默认安排',
      }, data.action)
      const target = Number.isInteger(data.year) ? String(data.year) :
        typeof data.date === 'string' && /^\d{4}-\d\d-\d\d$/.test(data.date) ? data.date : ''
      return ['日历配置', label ?? '修改日历配置', target]
    }
    if (path === 'test-data/import') return [
      lookup({ library: '用例库', plans: '测试计划', baselines: '测试基线' }, data.data?.module) ?? '工作区',
      '导入测试数据', ref('项目', data.project),
    ]
    if (path === 'auth/profile') return ['成员', '修改用户资料', ref('成员', data.id)]
    if (path === 'admin/departments') return ['成员', lookup({
      create: '新增部门', update: '编辑部门', delete: '删除部门', assign: '调整成员部门',
    }, data.action) ?? '修改部门', ref('部门', data.id)]
    if (path === 'auth/avatar') return ['成员', data.png === null ? '恢复默认头像' : '修改头像', ref('成员', data.id)]
    if (path === 'admin/roles') return ['成员', data.action === 'create' ? '新增角色' :
      data.action === 'delete' ? '删除角色' : '编辑角色', '']
    if (path === 'admin/user-status') return ['成员', data.disabled ? '停用账号' : '启用账号', ref('成员', data.id)]
    if (path === 'admin/project-members') return ['成员', '添加项目成员', join(ref('项目', data.project),
      Array.isArray(data.ids) && data.ids.slice(0, 8).map((id) => ref('成员', id)).filter(Boolean).join('、'))]
    if (path === 'admin/updates/apply') return ['系统更新', data.restore ? '恢复内置版本' : '应用系统更新']
    if (path === 'shared-views' && data.action === 'transfer')
      return ['缺陷', '修改转接预设', ref('项目', data.project)]
    if (path === 'shared-views' && data.action === 'favorite')
      return ['视图', data.selected ? '收藏菜单' : '取消收藏菜单', isMenuKey(data.key) ? data.key : '个人偏好']
    if (path === 'shared-views') return ['视图', lookup(viewActions, data.action) ?? '修改视图',
      join(ref('项目', data.project), data.scope === 'team' ? '团队视图' : '个人偏好')]
    const item = lookup(actions, path)
    if (item) {
      const target = path === 'admin/member' ? ref('成员', data.id) : path === 'admin/revoke' ? ref('邀请', data.id) :
        path === 'admin/invites' ? join(ref('邀请', sibResult), ref('项目', data.project) || '工作区') : ''
      return [...item, target]
    }
  }
  if (!['GET', 'POST', 'DELETE'].includes(method)) return
  const tool = /^tools(?:\/([a-f0-9-]{36}))?$/.exec(path)
  if (tool && (tool[1] || method === 'POST')) {
    return ['团队工具', method === 'GET' ? '下载工具' : method === 'DELETE' ? '删除工具' :
      tool[1] ? '更新工具' : '发布工具', tool[1] ?? sibResult]
  }
  const file = /^issues\/(\d{1,16})\/attachments(?:\/(\d{1,16}))?$/.exec(path)
  if (file && (file[2] || method === 'POST')) return ['附件',
    { GET: '下载附件', POST: '上传附件', DELETE: '删除附件' }[method],
    join(issueKey(Number(file[1])), ref('附件', Number(file[2] ?? sibResult)))]
  const evidence = /^step-evidence\/(\d+)\/(\d+)\/(\d+)\/(\d+)\/\d+\/[a-f0-9]{32}$/.exec(path)
  if (evidence) return ['测试计划', { GET: '下载执行证据', POST: '上传执行证据', DELETE: '删除执行证据' }[method],
    join(ref('项目', Number(evidence[1])), ref('计划', Number(evidence[2])), ref('用例', Number(evidence[3])))]
}
