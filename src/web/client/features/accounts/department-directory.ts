import { projectTree } from '../../../../shared/project-tree.mjs'
import type { Member } from '../../core/workspace'
import type { DepartmentChoice } from '../../ui/department-picker'
import { matchesUser, type Account } from './user-identity'

export type Department = { id: number; name: string; parentId?: number; managerId?: number; description: string }
export type DirectoryData = {
  rev: number; items: Department[]
  accounts: (Account & { rev: number; department: string; position: string })[]
}
// 0 = all, -1 = unassigned, string = a profile name not yet in the catalog.
export type Scope = number | string
export type Person = { member: Member; account: DirectoryData['accounts'][number]; scope: Scope }
export type Directory = ReturnType<typeof buildDirectory>

export function buildDirectory(data: DirectoryData, members: Member[]) {
  const byId = new Map(data.items.map(item => [item.id, item]))
  const byName = new Map(data.items.map(item => [item.name.toLowerCase(), item.id]))
  const accounts = new Map(data.accounts.map(a => [a.id, a]))
  const tree = projectTree(data.items)
  const paths = new Map<number, number[]>()
  const totals = new Map<Scope, number>()
  const pending = new Map<string, string>()
  const parents = new Set<number>()
  for (const { project: item } of tree) {
    if (item.parentId) parents.add(item.parentId)
    paths.set(item.id, [...(paths.get(item.parentId ?? 0) ?? []), item.id])
  }
  const people: Person[] = []
  for (const member of members) {
    const account = accounts.get(member.id)
    if (!account) continue
    const name = account.department.toLowerCase()
    const scope = byName.get(name) ?? (name || -1)
    if (typeof scope === 'string') pending.set(scope, account.department)
    people.push({ member, account, scope })
    const path = typeof scope === 'number' && paths.get(scope)
    for (const key of path || [scope]) totals.set(key, (totals.get(key) ?? 0) + 1)
  }
  totals.set(0, people.length)
  const count = (scope: Scope) => totals.get(scope) ?? 0
  const label = (scope: Scope) => typeof scope === 'string' ? pending.get(scope) :
    scope === 0 ? '全部成员' : scope === -1 ? '未分配' : byId.get(scope)?.name
  const choices: DepartmentChoice<number>[] = tree.map(({ project, depth }) => ({
    value: project.id, name: project.name, depth,
    path: paths.get(project.id)!.slice(0, -1).map(label).join(' / '),
    detail: count(project.id) + ' 人',
  }))
  return { ...data, byId, people, paths, parents, pending, count, label, tree, choices }
}

export function matchesPerson({ member, account }: Person, term: string) {
  return matchesUser(member, account, term) || account.position.toLowerCase().includes(term) ||
    account.department.toLowerCase().includes(term)
}
