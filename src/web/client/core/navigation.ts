import type { Issue } from './workspace'

export const pages = ['项目概览', '缺陷管理', '版本管理', '统计分析', '团队成员']
export const personal = ['我负责的', '我创建的', '我关注的']
export const personalFilters = (id: number) => [
  (i: Issue) => i.owner === id,
  (i: Issue) => i.reporter === id,
  (i: Issue) => i.followers.includes(id),
]
