import assert from 'node:assert/strict'
import { test } from 'node:test'
import { allowsDefectTransition, defectWorkflows } from '../../shared/defect-workflow.mjs'
import { actions, canMove, states, statesFor, transitions, transitionsFor } from '../../shared/workspace.mjs'

// D07 snapshots: each row is a source, each column a target in the listed order.
const keys = ['submitted', 'in_progress', 'fixed', 'reopened', 'released', 'rejected', 'suspended']
const labels = ['新提交', '处理中', '已修复', '重新打开', '已发布', '已拒绝', '挂起']
const kanban = ['0110011', '0010001', '0101100', '0110000', '0001000', '0001000', '0111110']
const eight = [
  '01100111', '00100011', '01011001', '01100001', '00010001', '00010001', '01111101', '11111110',
]
const legacy = ['01001', '10101', '01011', '10000', '11000']
const legacyLabels = ['待处理', '处理中', '待验证', '已关闭', '挂起']

function checkMatrix(key, stateKeys, names, matrix, edgeCount) {
  const workflow = defectWorkflows[key]
  assert.equal(workflow.key, key)
  assert.equal(workflow.version, 1)
  assert.equal(workflow.initial, stateKeys[0])
  assert.deepEqual(workflow.states.map((s) => s.key), stateKeys)
  assert.deepEqual(workflow.states.map((s) => s.label), names)
  assert.equal(workflow.states.flatMap((s) => s.next).length, edgeCount)
  let allowed = 0
  for (const [i, from] of stateKeys.entries()) {
    for (const [j, to] of stateKeys.entries()) {
      const actual = allowsDefectTransition(key, 1, from, to)
      assert.equal(actual, matrix[i][j] === '1', key + ': ' + from + ' -> ' + to)
      if (actual) allowed++
    }
  }
  assert.equal(allowed, edgeCount)
}

test('standard workflow appends suspension without renumbering persisted states or primary actions', () => {
  checkMatrix('legacy', ['pending', 'in_progress', 'awaiting_verification', 'closed', 'suspended'], legacyLabels, legacy, 11)
  assert.deepEqual(states, legacyLabels)
  assert.deepEqual(transitions, [[4, 1], [4, 0, 2], [4, 1, 3], [0], [0, 1]])
  assert.deepEqual(actions, ['开始处理', '提交验证', '确认验收', '重新打开', '恢复处理'])
})

test('Kanban has 18 edges and no closed state', () => {
  checkMatrix('kanban', keys, labels, kanban, 18)
  for (const key of keys) {
    assert.equal(allowsDefectTransition('kanban', 1, key, 'closed'), false)
    assert.equal(allowsDefectTransition('kanban', 1, 'closed', key), false)
  }
})

for (const key of ['scrum', 'waterfall', 'hybrid']) {
  test(key + ' has exactly the 32 documented edges', () => {
    checkMatrix(key, [...keys, 'closed'], [...labels, '关闭'], eight, 32)
  })
}

test('built-in workflows are immutable through every exposed level', () => {
  assert.ok(Object.isFrozen(defectWorkflows))
  for (const workflow of Object.values(defectWorkflows)) {
    assert.ok(Object.isFrozen(statesFor(workflow.key)))
    assert.ok(Object.isFrozen(transitionsFor(workflow.key)))
    assert.ok(transitionsFor(workflow.key).every(Object.isFrozen))
    assert.ok(Object.isFrozen(workflow))
    assert.ok(Object.isFrozen(workflow.states))
    for (const state of workflow.states) {
      assert.ok(Object.isFrozen(state))
      assert.ok(Object.isFrozen(state.next))
    }
  }
})

test('persisted indices preserve each template, including acceptance and reporter gates', () => {
  for (const workflow of ['legacy', 'scrum', 'kanban', 'waterfall', 'hybrid']) {
    const [matrix, order, names] = workflow === 'legacy' ? [legacy, [0, 1, 2, 3, 4], legacyLabels]
      : workflow === 'kanban' ? [kanban, [0, 1, 2, 4, 3, 5, 6], labels]
        : [eight, [0, 1, 2, 7, 3, 4, 5, 6], [...labels, '关闭']]
    assert.deepEqual(statesFor(workflow), order.map((index) => names[index]))
    for (const [state, i] of order.entries()) {
      for (const [target, j] of order.entries()) {
        const allowed = matrix[i][j] === '1'
        assert.equal(transitionsFor(workflow)[state].includes(target), allowed)
        for (const [role, id, accept, write] of [
          ['项目管理员', 1, true, true], ['测试工程师', 2, true, true],
          ['开发工程师', 3, false, true], ['产品经理', 4, true, true], ['观察员', 4, false, false],
        ]) {
          assert.equal(canMove({ workflow, state, reporter: 4 }, target, { role, id }),
            allowed && write && target !== 3, workflow + ': no plan ' + role + ' ' + state + ' -> ' + target)
          assert.equal(canMove({ workflow, state, reporter: 4, planVersion: 1 }, target, { role, id }),
            allowed && write && (target !== 3 || accept), workflow + ': ' + role + ' ' + state + ' -> ' + target)
        }
      }
    }
  }
  assert.deepEqual(statesFor('invalid'), [])
  assert.deepEqual(transitionsFor('invalid'), [])
  assert.equal(canMove({ workflow: 'invalid', state: 0 }, 1, { id: 1, role: '项目管理员' }), false)
})

const invalid = [null, undefined, false, '', '0', '1', 'constructor', '__proto__', 'unknown', [], {}, NaN, -1, 1.5, 5]

test('unknown templates, versions and state keys fail closed without coercion', () => {
  for (const value of [...invalid, 0, ['scrum'], ['submitted'], ['fixed']]) {
    assert.equal(allowsDefectTransition(value, 1, 'submitted', 'fixed'), false)
    assert.equal(allowsDefectTransition('scrum', value, 'submitted', 'fixed'), false)
    assert.equal(allowsDefectTransition('scrum', 1, value, 'fixed'), false)
    assert.equal(allowsDefectTransition('scrum', 1, 'submitted', value), false)
  }
})

test('canMove accepts only valid legacy indices, even for admins', () => {
  const admin = { id: 1, role: '项目管理员' }
  for (const value of [...invalid, [0], [1], 'pending', 'in_progress']) {
    assert.equal(canMove({ state: value }, 1, admin), false)
    assert.equal(canMove({ state: 0 }, value, admin), false)
  }
})

test('legacy role and reporter permissions apply to every state pair', () => {
  const noAcceptance = ['01001', '10101', '01001', '10000', '11000']
  const readOnly = Array(5).fill('00000')
  for (const [role, own, other] of [
    ['项目管理员', legacy, legacy],
    ['开发工程师', legacy, noAcceptance],
    ['测试工程师', legacy, legacy],
    ['产品经理', legacy, noAcceptance],
    ['观察员', readOnly, readOnly],
    ['未知角色', readOnly, readOnly],
  ]) {
    for (const [reporter, matrix] of [[1, own], [2, other]]) {
      for (let state = 0; state < legacy.length; state++) {
        for (let to = 0; to < legacy.length; to++) {
          const actual = canMove({ state, reporter, planVersion: 2 }, to, { id: 1, role })
          assert.equal(actual, matrix[state][to] === '1', role + ' reporter=' + reporter + ': ' + state + ' -> ' + to)
        }
      }
    }
  }
})
