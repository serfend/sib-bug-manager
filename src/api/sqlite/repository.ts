import type { DatabaseSync, StatementResultingChanges } from 'node:sqlite'
import type { LibraryPage, LibraryQuery, LibraryResults, LibrarySearch, Member } from '../../shared/workspace-types.js'
import type { WorkspaceRepository } from '../workspace/repository.js'

export interface SqliteRepository extends WorkspaceRepository {
  db: DatabaseSync
  close(): void
  hasWorkspace(): boolean
  getFounder(): number | undefined
  requireMember(id: number, session?: string): Member
  saveMembers(members: Member[]): void
  libraryWriter(project: number, actor: number, session?: string): NonNullable<WorkspaceRepository['library']>
  libraryPage(actor: Member, query: LibraryQuery, session?: string): LibraryPage
  librarySearch(actor: Member, query: LibrarySearch, session?: string): LibraryResults
  get(key: string): unknown
  set(key: string, value: unknown): StatementResultingChanges
}
