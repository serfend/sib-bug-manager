import type {
  Activity, Change, DefectFields, FaultCatalog, Issue, LibraryVersion, Member, MenuCatalog, ProductTrace, Project, Workspace,
} from '../../shared/workspace-types.js'

// Older clients may still submit member creation; the service rejects it explicitly.
export type Mutation = (Change | { kind: 'member' }) & { actor: number; project?: number }
export type IssueMutation = Extract<Mutation, { kind: 'create' | 'edit' | 'duplicate' | 'archivePlan' | 'comment' | 'watch' }>
// Staged per write, never part of the HTTP result or the synchronization journal.
export type IssueEvent = Pick<Issue, 'id' | 'project' | 'rev' | 'workflow'> & Pick<Activity, 'assignedTo' | 'assignedIds'> & {
  created?: true
  assignment?: 'assign' | 'unassign'
  mentioned?: number[]
  statusRecipients?: number[]
  fromState?: number
  toState?: number
}
export type MutationContext = { user: Member; members: Member[]; time: number; events?: IssueEvent[] }
export type MutationResult = number | undefined
export type Snapshot = Omit<Workspace, 'actor'> & { actor: number | undefined }

export type IssueColumns = Omit<Issue, keyof DefectFields | keyof ProductTrace | 'history' | 'tags' | 'followers' | 'planVersion' | 'suspension' |
  'productModel' | 'sampleChange' | 'workflow' | 'defectProfile' | 'duplicateOf' | 'duplicateSources' | 'owners' | 'sourceIds'>
export type IssueRow = IssueColumns & { extra: string | null }
export type EventColumns = Omit<Activity, 'archivedPlan' | 'assignedIds' | 'flowOwners' | 'flowDepartment' | 'flowNote' | 'wake'>
export type EventRow = {
  [K in keyof EventColumns]-?: undefined extends Activity[K] ? NonNullable<Activity[K]> | null : Activity[K]
} & { extra: string | null }
export type IssueRelations = {
  issue_history: EventRow
  issue_tags: { tag: number }
  issue_followers: { member: number }
}

interface Directory {
  getMenuCatalog(): MenuCatalog | undefined
  getFaultCatalog(): FaultCatalog | undefined
  getFounder?(): number | undefined
  getMembers(): Member[]
  getProjects(): Project[]
}

export interface WorkspaceReader extends Directory {
  getMemberLogins?(): Map<number, string> | undefined
  getRoleCatalog?(): Workspace['roleCatalog']
  listIssues(projectIds?: number[]): Issue[]
}

export interface IssueWriter {
  getIssue(id: number): Issue | undefined
  saveIssue(issue: Issue): void
}

// Within a single transaction. An async adapter can preload locked rows and flush after validation.
export interface WorkspaceWriter extends Directory, IssueWriter {
  library?: {
    latest(id: number): LibraryVersion | undefined
    byCode(code: string): LibraryVersion | undefined
    append(item: LibraryVersion): void
  }
  setSeen(member: number, time: number): void
  nextIssueId(): number
  saveProjects(projects: Project[]): void
  saveFaultCatalog(catalog: FaultCatalog): void
  saveMenuCatalog(catalog: MenuCatalog): void
  // For append-only changes: history contains pending events, not the persisted log.
  issueChanges?: IssueWriter
}

export interface WorkspaceRepository extends WorkspaceReader, WorkspaceWriter {
  transaction<T>(work: () => T): T
  getSeen(member: number): number | undefined
  listSeen(): Workspace['seen']
}
