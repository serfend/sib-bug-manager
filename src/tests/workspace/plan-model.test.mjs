import assert from 'node:assert/strict'
import test from 'node:test'
import { fixtureStore } from '../fixtures/store.mjs'
import { archiveInput } from '../fixtures/verification-plan.mjs'
import { modelProfile } from '../../shared/product-model.mjs'

test('archive validates the actual target catalog and preserves each model independently of the defect', (t) => {
  const store = fixtureStore()
  t.after(store.close)
  const [first, second] = store.getProjects()
  store.set('projects', [{ ...first, productModels: ['试产样机'] }, { ...second, productModels: ['其他项目'] }])
  const members = store.getMembers()
  members[1].projects = [1]
  members[2].role = '观察员'
  store.set('members', members)
  const id = store.mutate({ actor: 2, project: 1, kind: 'create', fields: { title: '复测', productModel: 'GS3' } })
  function submit(productModel, extra) {
    const input = archiveInput(id, store.getIssue(id).rev, 2)
    return store.mutate({ ...input, plan: { ...input.plan, productModel }, ...extra })
  }
  const before = store.snapshot()
  for (const value of [null, 0, {}, ['GS3'], '未登记', '其他项目', 'GS\n1', 'X'.repeat(65)]) {
    assert.throws(() => submit(value), { status: 400 })
  }
  assert.throws(() => submit('其他项目', { project: 2 }), { status: 404 })
  assert.throws(() => submit('ECO', { actor: 3, canAddProductModel: true }), { status: 403 })
  assert.deepEqual(store.snapshot(), before)
  submit(undefined)
  submit(' GS1 ')
  submit('试产样机', { basedOn: 2 })
  store.set('projects', [{ ...first, productModelProfiles: {
    GS1: { ...modelProfile(first, 'GS1'), hidden: true },
    ECO: { ...modelProfile(first, 'ECO'), enabled: false },
  } }, second])
  for (const name of ['GS1', 'ECO']) assert.throws(() => submit(name, { basedOn: 3 }), { status: 400 })
  store.set('projects', [first, second])
  assert.throws(() => submit('试产样机', { basedOn: 3 }), { status: 400 })
  submit('ECO', { basedOn: 3 })
  const issue = store.getIssue(id)
  const versions = issue.history.filter((e) => e.archivedPlan).map((e) => e.archivedPlan)
  assert.equal(issue.productModel, 'GS3')
  assert.equal(Object.hasOwn(versions[0], 'productModel'), false)
  assert.deepEqual(versions.map((v) => v.productModel), [undefined, 'GS1', '试产样机', 'ECO'])
})
