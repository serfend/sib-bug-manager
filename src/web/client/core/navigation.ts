import type { Filter, Issue } from './workspace'
import { ownerIds } from '../../../shared/issue-owners.mjs'
import { menuManagement } from '../../../shared/menu-catalog.mjs'

export { menuManagement }
export { pageTitle, projectArchitecture, projectManagement } from '../../../shared/menu-catalog.mjs'
export const projectsHash = '#projects'
export const architectureHash = '#architecture'
export const menusHash = '#menus'

export const myWork = '我的工作台'
export const calendarPage = '日历'
export const calendarHash = '#calendar'
export const systemConfig = '系统配置'
export const calendarSettings = '日历配置'
export const calendarSettingsHash = '#calendar-settings'
export const modelSettings = '模型设置'
export const modelSettingsHash = '#model-settings'
export const turnSettings = '远程中继'
export const turnSettingsHash = '#turn-settings'
export const knowledgePage = '知识库'
export const knowledgeHash = '#knowledge'
export const teamToolsPage = '团队工具'
export const momentsPage = '朋友圈'
export const momentsHash = '#moments'
export const chatPage = '即时沟通'
export const chatHash = '#chat'
export const profilePage = '个人主页'
export const profileSections = { business: '业务', settings: '配置', shortcuts: '快捷键', account: '账号', login: '登录' } as const
export type ProfileSection = keyof typeof profileSections
export const profileHash = (section?: ProfileSection) => section ? '#profile/' + section : '#profile'
export function profileRoute(hash: string) {
  if (hash === profileHash()) return { page: profilePage }
  const profile = (Object.keys(profileSections) as ProfileSection[]).find((key) => hash === profileHash(key))
  return profile && { page: profilePage, profile }
}
export const systemManagement = '系统管理'
export const toolManagement = '工具管理'
export const systemLogs = '系统日志'
export const operationsManagement = '运维管理'
export const isSystemPage = (name: string) =>
  name === menuManagement || name === systemLogs || name === toolManagement || name === operationsManagement ||
  name === calendarSettings || name === modelSettings || name === turnSettings
export const userManagement = '用户管理'
export const departmentManagement = '部门管理'
export const departmentsHash = '#departments'
export const permissionManagement = '权限管理'
export const isAccountPage = (name: string) => name === userManagement || name === departmentManagement || name === permissionManagement
export const businessManagement = '业务管理'
export const businessSettings = '业务配置'
export type JumpTarget =
  | { kind: 'issue'; id: number }
  | { kind: 'project'; project: number }
  | { kind: 'library'; project: number; id: number }
  | { kind: 'plan'; project: number; plan: number; caseId?: number }
  | { kind: 'baseline'; project: number; baseline: number }

export type PlanArrival = {
  project: number; plan?: number; caseId?: number; baseline?: number
  reviewIds?: number[]
  library?: { project: number; id: number }
  tab?: number; result?: number; run?: number; filter?: Filter
}

// Stored views use the original page names. Change labels, not those identifiers.
export const pages = ['项目概览', '缺陷管理', '版本管理', '统计分析', '团队成员', '测试计划']
export const libraryPage = '用例库'
export const baselinePage = '基线评审'
export const reviewPage = '测试评审'
export const planPages = [pages[5], reviewPage, libraryPage, baselinePage]
export const personal = ['我负责的', '我创建的', '我关注的']
export const responsePage = '响应效率'
export const transferPage = '转接预设'
export const sourcePages = { design: '设计变更管理', complaint: '客诉管理' }
export const sourceTypeFor = (page: string) => page === sourcePages.design ? 'design' :
  page === sourcePages.complaint ? 'complaint' : undefined
export const sourceRoute = (hash: string) => hash === '#sources/design' ? sourcePages.design :
  hash === '#sources/complaint' ? sourcePages.complaint : undefined
export const personalFilters = (id: number) => [
  (i: Issue) => ownerIds(i).includes(id),
  (i: Issue) => i.reporter === id,
  (i: Issue) => i.followers.includes(id),
]
