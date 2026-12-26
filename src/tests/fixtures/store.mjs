import { openStore } from '../../api/store.mjs'
import { roles } from '../../shared/workspace.mjs'

// Repository tests operate below the HTTP account boundary.
export function fixtureStore(filename = ':memory:', count = 0) {
  const store = openStore(filename)
  store.set('projects', [{ id: 1, name: 'A' }, { id: 2, name: 'B' }])
  store.set('members', [0, 1, 1, 1, 1, 2, 2, 3].map((role, index) => ({
    id: index + 1, name: '成员' + (index + 1), role: roles[role], projects: [1, 2],
  })))
  for (let i = 0; i < count; i++) {
    store.mutate({ actor: 1, project: i % 2 + 1, kind: 'create', fields: { title: '缺陷' + i } })
  }
  return store
}
