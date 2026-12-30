// @ts-check
/** @import { ContactBook, ContactChange, ContactDirectory } from '../../shared/chat-types.js' */
import { randomUUID } from 'node:crypto'
import { check } from './workspace-rules.mjs'

export const chatContactsTable = `
  CREATE TABLE IF NOT EXISTS chat_contacts (
    project integer NOT NULL, member integer NOT NULL, rev integer NOT NULL, data text NOT NULL,
    PRIMARY KEY(project,member)
  );`

/** @param {ContactBook} book @param {ContactChange} change @param {Set<number>} active @param {number} actor */
export function changeGroups(book, change, active, actor) {
  const { groups } = book
  const { id, kind } = change
  if (id !== undefined || kind === 'delete') check(groups.some(g => g.id === id), '联系人分组不存在', 404)
  if (kind === 'delete') return groups.filter(g => g.id !== id)
  const { name, members } = change
  check(kind === 'save' && typeof name === 'string' && name.isWellFormed() && name.trim() &&
    name.trim().length <= 40 && !/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(name), '请填写有效的分组名称，最多 40 个字符')
  check(!groups.some(g => g.id !== id && g.name.toLowerCase() === name.trim().toLowerCase()), '分组名称已存在')
  check(Array.isArray(members) && members.every(m => m !== actor && active.has(m)) &&
    new Set(members).size === members.length, '请选择当前项目的有效联系人')
  const group = { id: id ?? randomUUID(), name: name.trim(), members }
  if (id) return groups.map(g => g.id === id ? group : g)
  check(groups.length < 100, '最多创建 100 个联系人分组')
  return [...groups, group]
}

// Only catalogued departments on an active member's path are visible to collaborators.
/** @param {string|undefined} data @param {{member:number, department:string|null}[]} rows @param {Set<number>} active */
export function contactStructure(data, rows, active) {
  /** @type {ContactDirectory['departments']} */
  const items = data ? JSON.parse(data).items : []
  const byId = new Map(items.map(item => [item.id, item]))
  const byName = new Map(items.map(item => [item.name.toLowerCase(), item]))
  const visible = new Set()
  /** @type {ContactDirectory['assignments']} */
  const assignments = {}
  for (const { member, department } of rows) {
    if (!active.has(member) || !department) continue
    let item = byName.get(department.toLowerCase())
    if (item) assignments[member] = item.id
    while (item && !visible.has(item.id)) {
      visible.add(item.id)
      item = byId.get(item.parentId ?? 0)
    }
  }
  const departments = items.filter(item => visible.has(item.id)).map(({ id, name, parentId }) => ({ id, name, parentId }))
  return { departments, assignments }
}
