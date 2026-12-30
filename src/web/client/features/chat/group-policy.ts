import { AtSign, Bell, BellOff, FolderClosed, ListTodo, Megaphone, MessageSquareOff, UsersRound } from 'lucide-react'
import type { GroupDelivery } from '../../../../shared/chat-types'

export const modes = [
  ['notify', '接收并提醒', Bell],
  ['silent', '接收但不提醒', BellOff],
  ['folded', '收入群折叠列表', FolderClosed],
  ['blocked', '屏蔽', MessageSquareOff],
] as const

export const flags = [
  ['atMe', '@我的', AtSign],
  ['atAll', '@全体', UsersRound],
  ['announcement', '群公告', Megaphone],
  ['todo', '群待办', ListTodo],
] as const

export type PolicyMode = typeof modes[number][0]

export function policyMode(delivery: GroupDelivery): PolicyMode {
  return delivery.folded ? 'folded' : delivery.mode
}

export function setPolicyMode(current: GroupDelivery, value: PolicyMode): GroupDelivery {
  return value === 'folded' ? { mode: current.mode === 'silent' ? 'silent' : 'notify', folded: true }
    : { mode: value, folded: false }
}
