export interface Member {
  id: number
  name: string
  role: string
  projects?: number[]
}
export interface Activity {
  fromState?: number
  toState?: number
  assignedTo?: number
  user: number
  time: number
  text?: string
  action?: string
}
// Omitted choices are unspecified. In an edit the whole object is replaced; {} clears it.
export type SampleChange = {
  verification?: 'inVivo' | 'inVitro' | 'both'
} & ({ changed: true; content: string } | { changed?: false; content?: never })

export interface Issue {
  id: number
  project: number
  title: string
  description: string
  sampleChange?: SampleChange
  owner: number
  reporter: number
  state: number
  priority: number
  module: number
  version: number
  environment: number
  tags: number[]
  followers: number[]
  updated: number
  created: number
  history: Activity[]
  rev: number
}
export type Draft = Pick<
  Issue,
  'title' | 'description' | 'owner' | 'priority' | 'module' | 'version' | 'environment' | 'tags' | 'sampleChange'
>
export type Project = { id: number; name: string }
export interface Workspace {
  actor: number
  issues: Issue[]
  members: Member[]
  projects: Project[]
  seen: Record<number, number | undefined>
}

export type IssueFields = Partial<Draft & Pick<Issue, 'state'>>
type Target = Pick<Issue, 'id'> & Partial<Pick<Issue, 'rev'>>
export type Change =
  | { kind: 'create'; fields: IssueFields & Pick<Issue, 'title'> }
  | { kind: 'edit'; targets: Required<Target>[]; fields: IssueFields }
  | { kind: 'watch'; targets: Target[]; watch: boolean }
  | { kind: 'comment'; targets: Target[]; text: string }
  | { kind: 'project'; name: string }
  | { kind: 'rename'; name: string; baseName?: string }
  | { kind: 'seen'; through?: number }
