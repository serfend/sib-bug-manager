// @ts-check
/** @import { DatabaseSync } from 'node:sqlite' */
/** @import { Issue } from '../../shared/workspace-types.js' */
import { isDeepStrictEqual } from 'node:util'
import { createIssueStorage } from './issue-storage.mjs'
import { applyMigrations } from './migrations.mjs'
import { collectLegacyModel } from '../workspace/product-models.mjs'

// Append only. Entry i upgrades user_version from i to i + 1.
const migrations = [createRelationalIssues, migrateProductModels]
export const issueSchemaVersion = migrations.length

/** @param {DatabaseSync} db */
export function migrateIssues(db) {
  applyMigrations(db, migrations)
}

/** @param {DatabaseSync} db */
function migrateProductModels(db) {
  const data = db.prepare("SELECT data FROM workspace WHERE key='projects'").get()?.data
  if (typeof data !== 'string') return // A new store has not been bootstrapped yet.
  /** @type {import('../../shared/workspace-types.js').Project[]} */
  const projects = JSON.parse(data)
  const catalogs = new Map()
  for (const { project, extra } of db.prepare('SELECT project, extra FROM issues WHERE extra IS NOT NULL ORDER BY id').iterate()) {
    if (typeof extra === 'string') collectLegacyModel(catalogs, Number(project), extra)
  }
  if (!catalogs.size) return
  for (const project of projects) {
    const models = catalogs.get(project.id)
    if (models) project.productModels = [...new Set([...(project.productModels ?? []), ...models])]
  }
  db.prepare("UPDATE workspace SET data=? WHERE key='projects'").run(JSON.stringify(projects))
}

const schema = `
  CREATE TABLE issues (
    id INTEGER PRIMARY KEY,
    project INTEGER NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL,
    owner INTEGER NOT NULL, reporter INTEGER NOT NULL, state INTEGER NOT NULL,
    priority INTEGER NOT NULL, module INTEGER NOT NULL, version INTEGER NOT NULL,
    environment INTEGER NOT NULL, created REAL NOT NULL, updated REAL NOT NULL,
    rev INTEGER NOT NULL, extra TEXT
  ) STRICT;
  CREATE INDEX issues_project_id ON issues(project, id DESC);
  CREATE INDEX issues_project_updated ON issues(project, updated DESC, id DESC);
  CREATE INDEX issues_project_created ON issues(project, created DESC, id DESC);

  CREATE TABLE issue_history (
    issue_id INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
    position INTEGER NOT NULL CHECK (position >= 0),
    user INTEGER NOT NULL, time REAL NOT NULL, action TEXT, text TEXT,
    assignedTo INTEGER, fromState INTEGER, toState INTEGER, extra TEXT,
    PRIMARY KEY (issue_id, position)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX issue_history_time ON issue_history(time, issue_id);

  CREATE TABLE issue_followers (
    issue_id INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
    position INTEGER NOT NULL CHECK (position >= 0), member INTEGER NOT NULL,
    PRIMARY KEY (issue_id, position)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX issue_followers_member ON issue_followers(member, issue_id);
  CREATE TABLE issue_tags (
    issue_id INTEGER NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
    position INTEGER NOT NULL CHECK (position >= 0), tag INTEGER NOT NULL,
    PRIMARY KEY (issue_id, position)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX issue_tags_tag ON issue_tags(tag, issue_id);
`

/** @param {DatabaseSync} db */
function copyLegacyIssues(db) {
  const { saveIssue, getIssue } = createIssueStorage(db)
  const rows = db.prepare('SELECT id, data FROM issues_legacy_v0 ORDER BY id')
  const counts = {
    issues: db.prepare('SELECT count(*) AS n FROM issues_legacy_v0').get()?.n,
    issue_history: 0,
    issue_followers: 0,
    issue_tags: 0,
  }
  for (const { id, data } of rows.iterate()) {
    /** @type {Issue} */
    let issue
    try {
      if (typeof data !== 'string') throw Error()
      issue = JSON.parse(data)
    } catch {
      throw Error(`缺陷 #${id} 迁移失败：JSON 无效`)
    }
    if (issue?.id !== id) throw Error(`缺陷 #${id} 迁移失败：ID 不一致`)
    try {
      saveIssue(issue)
    } catch (error) {
      throw Error(`缺陷 #${id} 迁移失败：${error instanceof Error ? error.message : error}`)
    }
    counts.issue_history += issue.history.length
    counts.issue_followers += issue.followers.length
    counts.issue_tags += issue.tags.length
  }
  for (const [table, expected] of Object.entries(counts)) {
    const n = db.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n
    if (n !== expected) throw Error(`缺陷迁移失败：${table} 行数不一致`)
  }
  // Re-read both sides after the last insert. Keep only one aggregate in memory.
  for (const { id, data } of rows.iterate()) {
    if (typeof data !== 'string' || typeof id !== 'number' || !isDeepStrictEqual(JSON.parse(data), getIssue(id))) {
      throw Error(`缺陷 #${id} 迁移失败：内容校验不一致`)
    }
  }
}

/** @param {DatabaseSync} db */
function createRelationalIssues(db) {
  const columns = db.prepare('PRAGMA table_xinfo(issues)').all()
  const legacy = columns.length > 0
  if (legacy) {
    if (columns.length !== 2 || columns[0].name !== 'id' || !columns[0].pk || columns[1].name !== 'data') {
      throw Error('缺陷迁移失败：无法识别 issues 表结构')
    }
    // ALTER TABLE would silently redirect custom foreign keys to the archive.
    const dependent = db.prepare(`
      SELECT 1 FROM sqlite_schema s, pragma_foreign_key_list(s.name) fk
      WHERE s.type='table' AND fk."table"='issues' COLLATE NOCASE LIMIT 1
    `).get()
    if (dependent) throw Error('缺陷迁移失败：存在指向旧 issues 表的自定义外键')
    db.exec('ALTER TABLE issues RENAME TO issues_legacy_v0')
  } else if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name='issues_legacy_v0'").get()) {
    throw Error('缺陷迁移失败：仅存在旧库归档')
  }
  db.exec(schema)
  if (legacy) copyLegacyIssues(db)
}
