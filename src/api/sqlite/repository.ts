import type { DatabaseSync, StatementResultingChanges } from 'node:sqlite'
import type { Member } from '../../shared/workspace-types.js'
import type { WorkspaceRepository } from '../workspace/repository.js'

export interface SqliteRepository extends WorkspaceRepository {
  db: DatabaseSync
  close(): void
  hasWorkspace(): boolean
  saveMembers(members: Member[]): void
  get(key: string): unknown
  set(key: string, value: unknown): StatementResultingChanges
}
