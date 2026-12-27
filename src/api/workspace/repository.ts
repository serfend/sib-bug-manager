import type { Activity, Change, Issue, Member, Project, Workspace } from '../../shared/workspace-types.js'

// Older clients may still submit member creation; the service rejects it explicitly.
export type Mutation = (Change | { kind: 'member' }) & { actor: number; project?: number }
export type IssueMutation = Extract<Mutation, { kind: 'create' | 'edit' | 'comment' | 'watch' }>
// Staged per write, never part of the HTTP result or the synchronization journal.
export type IssueEvent = Pick<Issue, 'id' | 'project' | 'rev'> & {
  created?: true
  assignment?: 'assign' | 'unassign'
  fromState?: number
  toState?: number
}
export type MutationContext = { user: Member; members: Member[]; time: number; events?: IssueEvent[] }
export type MutationResult = number | undefined
export type Snapshot = Omit<Workspace, 'actor'> & { actor: number | undefined }

export type IssueColumns = Omit<Issue, 'history' | 'tags' | 'followers'>
export type IssueRow = IssueColumns & { extra: string | null }
export type EventRow = {
  [K in keyof Activity]-?: undefined extends Activity[K] ? NonNullable<Activity[K]> | null : Activity[K]
} & { extra: string | null }
export type IssueRelations = {
  issue_history: EventRow
  issue_tags: { tag: number }
  issue_followers: { member: number }
}

interface Directory {
  getMembers(): Member[]
  getProjects(): Project[]
}

export interface WorkspaceReader extends Directory {
  listIssues(projectIds?: number[]): Issue[]
}

export interface IssueWriter {
  getIssue(id: number): Issue | undefined
  saveIssue(issue: Issue): void
}

// Within a single transaction. An async adapter can preload locked rows and flush after validation.
export interface WorkspaceWriter extends Directory, IssueWriter {
  setSeen(member: number, time: number): void
  nextIssueId(): number
  saveProjects(projects: Project[]): void
  // For edit/comment/watch only: history contains pending events, not the persisted log.
  issueChanges?: IssueWriter
}

export interface WorkspaceRepository extends WorkspaceReader, WorkspaceWriter {
  transaction<T>(work: () => T): T
  getSeen(member: number): number | undefined
  listSeen(): Workspace['seen']
}
