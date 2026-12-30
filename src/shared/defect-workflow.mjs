// @ts-check

/** @param {string} key @param {string} label @param {string[]} next */
function state(key, label, next) {
  return Object.freeze({ key, label, next: Object.freeze(next) })
}

/** @param {string} key @param {ReturnType<typeof state>[]} states */
function template(key, states) {
  return Object.freeze({ key, version: 1, initial: states[0].key, states: Object.freeze(states) })
}

// Legacy state positions are persisted; the last target is the primary action.
const legacy = [
  state('pending', '待处理', ['suspended', 'in_progress']),
  state('in_progress', '处理中', ['suspended', 'pending', 'awaiting_verification']),
  state('awaiting_verification', '待验证', ['suspended', 'in_progress', 'closed']),
  state('closed', '已关闭', ['pending']),
  state('suspended', '挂起', ['pending', 'in_progress']),
]

const kanban = [
  state('submitted', '新提交', ['in_progress', 'fixed', 'rejected', 'suspended']),
  state('in_progress', '处理中', ['fixed', 'suspended']),
  state('fixed', '已修复', ['in_progress', 'reopened', 'released']),
  state('reopened', '重新打开', ['in_progress', 'fixed']),
  state('released', '已发布', ['reopened']),
  state('rejected', '已拒绝', ['reopened']),
  state('suspended', '挂起', ['in_progress', 'fixed', 'reopened', 'released', 'rejected']),
]

// D07: the eight-state templates add a bidirectional edge to closed for every state.
const eightStates = [
  ...kanban.map(({ key, label, next }) => state(key, label, [...next, 'closed'])),
  state('closed', '关闭', kanban.map(({ key }) => key)),
]

export const defectWorkflows = Object.freeze({
  legacy: template('legacy', legacy),
  kanban: template('kanban', kanban),
  scrum: template('scrum', eightStates),
  waterfall: template('waterfall', eightStates),
  hybrid: template('hybrid', eightStates),
})

const templates = Object.values(defectWorkflows)

/**
 * Checks the template edge only. Callers must also enforce permissions.
 * @param {unknown} key @param {unknown} version @param {unknown} from @param {unknown} to
 */
export function allowsDefectTransition(key, version, from, to) {
  const workflow = templates.find((item) => item.key === key && item.version === version)
  if (!workflow || typeof to !== 'string') return false
  return workflow.states.find((item) => item.key === from)?.next.includes(to) ?? false
}
