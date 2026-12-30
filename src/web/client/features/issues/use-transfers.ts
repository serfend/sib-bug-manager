import { useEffect, useMemo, useState } from 'react'
import type { TransferPreset } from '../../../../shared/workspace-types'
import { transferContacts } from '../../../../shared/transfer-presets.mjs'
import { useApp } from '../../core/workspace'
import { preference } from './view-preferences'

export type DepartmentOption = { name: string; managerId?: number }
export type DepartmentSource = { catalog: DepartmentOption[]; loading: boolean; failed: boolean }
type Data = {
  actor: number; project: number; departments?: DepartmentOption[]
  personal: { rev: number; transfers?: TransferPreset[] }
}

// Keep the server's project visibility rules, plus names already used in this form's scope.
export function departmentOptions({ catalog, loading, failed }: DepartmentSource, history: string[] = []) {
  const names = new Set([...catalog.map(item => item.name), ...history])
  return { options: Array.from(names, name => ({ name, value: name })), loading, failed }
}

// Load on opening a menu/form, never once per row in the issue table.
export function useTransfers(enabled = true, departments = false) {
  const { user, project, members } = useApp()
  const [result, set] = useState<Data>()
  const [problem, fail] = useState('')
  const [request, reload] = useState(0)
  const actor = user.id
  const id = project.id
  const contacts = useMemo(() => transferContacts(members, id), [members, id])
  const data = enabled && result?.actor === actor && result.project === id ? result : undefined
  useEffect(() => {
    if (!enabled) return
    let active = true
    fail('')
    preference(actor, id, undefined, departments ? 'departments' : 'transfers').then(next => {
      if (active) set(next)
    }).catch(error => { if (active) fail(error.message) })
    return () => { active = false }
  }, [enabled, actor, id, request, departments])
  return {
    data, problem, items: data?.personal.transfers ?? [], contacts,
    departmentSource: { catalog: data?.departments ?? [], loading: enabled && !data && !problem, failed: !!problem },
    retry: () => { set(undefined); reload(n => n + 1) },
    async save(input: object) {
      if (!data) return
      const next = await preference(actor, id, { scope: 'personal', action: 'transfer', rev: data.personal.rev, ...input })
      set({ ...next, departments: data.departments })
    },
  }
}
