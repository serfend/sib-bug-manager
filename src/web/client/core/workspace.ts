import { createContext, useContext } from 'react'
import type { Change, FaultCatalog, Issue, Member, MenuEntry, Project, RoleDefinition } from '../../../shared/workspace-types'
import type { PlanArrival } from './navigation'

export type { Activity, Draft, Issue, Member, Project, RoleDefinition, Workspace } from '../../../shared/workspace-types'
export type Field = 'state' | 'priority' | 'owner' | 'module' | 'version' | 'tag' | 'environment' | 'reporter'
export type FilterField = Field | 'sampleChanged' | 'sampleVerification'
export type Filter = Partial<Record<FilterField, number>> & { productModel?: string }
export type Review = { order: number[]; step?: -1 | 1; column?: number }
export const targets = (issues: Issue[]) => issues.map(({ id, rev }) => ({ id, rev }))

export const Context = createContext<{
  user: Member
  members: Member[]
  directory: Member[]
  roleCatalog: RoleDefinition[]
  projects: Project[]
  faultCatalog: FaultCatalog
  project: Project
  issues: Issue[]
  canLeaveDialog: React.RefObject<(() => boolean) | null>
  refresh: () => Promise<void>
  change: (input: Change, success?: string, onConflict?: () => void) => Promise<number | undefined>
  toast: (text: string) => void
  open: (id: number, review?: Review) => void
  go: (page: string, filter?: Filter) => void
  message: (member: number) => void
  chatPages: MenuEntry[]
  shareCurrent?: MenuEntry
  visitPlan: (target: PlanArrival, page?: string) => void
  visitSource: (project: number, id: number) => void
  changePlanTab: (tab: number) => void
}>(null!)
export const useApp = () => useContext(Context)
