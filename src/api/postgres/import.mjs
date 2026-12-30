import { DatabaseSync } from 'node:sqlite'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { issueSchemaVersion, migrateIssues } from '../sqlite/issue-migration.mjs'
import { issueCodec } from '../workspace/issue-codec.mjs'
import { directorySources, table, transfer } from './transfer.mjs'
import { attachmentSource, stepEvidenceSource } from './import-attachments.mjs'
import { checkToolFile } from '../workspace/team-tools.mjs'
import { toolLinkError } from '../../shared/team-tools.mjs'
import { openPostgres } from './connection.mjs'

function toolSource(sqlite) {
  const exists = sqlite.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='team_tools'").get()
  function* rows() {
    if (!exists) return
    for (const row of sqlite.prepare('SELECT * FROM team_tools ORDER BY id').iterate()) {
      row.url ??= ''
      if (row.url) {
        const error = toolLinkError(row.url)
        if (error) throw Error(error)
      } else checkToolFile(row.filename, Buffer.from(row.data))
      yield row
    }
  }
  return table('team_tools', 'id rev title version description filename size publisher updated data url', rows, 'id COLLATE "C"')
}

function chatSources(sqlite) {
  const hasTable = sqlite.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?")
  const hasOwner = sqlite.prepare('PRAGMA table_info(chat_rooms)').all().some((c) => c.name === 'owner')
  const memberColumns = new Set(sqlite.prepare('PRAGMA table_info(chat_members)').all().map((c) => c.name))
  const messageColumns = new Set(sqlite.prepare('PRAGMA table_info(chat_messages)').all().map((c) => c.name))
  function source(name, columns, order, pgOrder, start) {
    const from = name === 'chat_attachments' && !hasTable.get(name) ? 'chat_images' : name
    const exists = hasTable.get(from)
    const rows = () => exists ? sqlite.prepare('SELECT * FROM ' + from + ' ORDER BY ' + order).iterate() : []
    return table(name, columns, rows, pgOrder, start)
  }
  return [
    source('chat_rooms', hasOwner ? 'project id kind name owner' : 'project id kind name',
      'project,id', 'project,id COLLATE "C"'),
    source('chat_contacts', 'project member rev data', 'project,member', 'project,member'),
    source('chat_availability', 'member mode', 'member', 'member'),
    source('chat_friends', 'first_id second_id requester token accepted', 'first_id,second_id', 'first_id,second_id'),
    source('chat_contact_profiles', 'owner member rev remark phone muted blocked hide_theirs hide_mine chat_only',
      'owner,member', 'owner,member'),
    source('chat_announcements', 'project room id author created title text', 'project,room', 'project,room COLLATE "C"'),
    source('chat_members', 'project room member seen' + (memberColumns.has('remark') ? ' remark' : '') +
      (memberColumns.has('confirmed_announcement') ? ' confirmed_announcement' : '') +
      (memberColumns.has('delivery') ? ' delivery folded notifications seen_todo' : ''),
    'project,room,member', 'project,room COLLATE "C",member'),
    source('chat_member_settings', 'project room member manager silenced card removed',
      'project,room,member', 'project,room COLLATE "C",member'),
    source('chat_inbox', 'project room member dismissed through_id cleared_through',
      'project,room,member', 'project,room COLLATE "C",member'),
    source('chat_messages', 'id project room sender client_id created text issue reply recalled filename size type data' +
      (messageColumns.has('page_key') ? ' page_key markdown' : '') +
      (messageColumns.has('card_kind') ? ' card_kind card_id card_name' : ''), 'id', 'id', 1),
    source('chat_attachments', 'message position text_offset filename size type width height data',
      'message,position', 'message,position'),
    source('chat_message_state', 'project room message member version featured todo' +
      (memberColumns.has('delivery') ? ' todo_version todo_by' : ''), 'message,member', 'message,member'),
    source('chat_assists', 'message sharer state expires', 'message', 'message'),
    source('chat_forwards', 'message preview content', 'message', 'message'),
  ]
}

function momentSources(sqlite) {
  const hasTable = sqlite.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?")
  function source(name, columns, order) {
    const exists = hasTable.get(name)
    // Preserve the high-water marks of deleted posts and notifications too.
    const last = exists && order === 'id' && sqlite.prepare('SELECT seq FROM sqlite_sequence WHERE name=?').get(name)
    const rows = () => exists ? sqlite.prepare('SELECT * FROM ' + name + ' ORDER BY ' + order).iterate() : []
    return table(name, columns, rows, order, order === 'id' ? (last?.seq ?? 0) + 1 : undefined)
  }
  return [
    source('moments', 'id author created text visibility images', 'id'),
    source('moment_audience', 'post kind target', 'post,kind,target'),
    source('moment_group_readers', 'post member group_id', 'post,member,group_id'),
    source('moment_preferences', 'member data', 'member'),
    source('moment_history_limits', 'member visible_days', 'member'),
    source('moment_images', 'post position data', 'post,position'),
    source('moment_activity', 'id post actor created text reply_to', 'id'),
    source('moment_inbox', 'member activity kind seen', 'member,activity'),
  ]
}

function sources(sqlite) {
  const calendar = sqlite.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='calendar_events'").get()
  const calendarSettings = sqlite.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='calendar_settings'").get()
  const sql = (name, columns, order = 'issue_id,position', start) =>
    table(name, columns, () => sqlite.prepare('SELECT * FROM ' + name + ' ORDER BY ' + order).iterate(), order, start)
  return [
    ...directorySources(sqlite),
    sql('issues', issueCodec.issueFields.join(' ') + ' extra', 'id', 1),
    sql('issue_history', 'issue_id position ' + issueCodec.eventFields.join(' ') + ' extra'),
    sql('issue_followers', 'issue_id position member'),
    sql('issue_tags', 'issue_id position tag'),
    attachmentSource(sqlite),
    stepEvidenceSource(sqlite),
    toolSource(sqlite),
    ...chatSources(sqlite),
    ...momentSources(sqlite),
    table('calendar_events', 'member id rev first_day last_day data', () => calendar ?
      sqlite.prepare('SELECT * FROM calendar_events ORDER BY member,id').iterate() : [], 'member,id COLLATE "C"'),
    table('calendar_settings', 'id data', () => calendarSettings ?
      sqlite.prepare('SELECT * FROM calendar_settings').iterate() : [], 'id'),
  ]
}

// Offline only. Never open a source via the service: it would upgrade it in place
// and could seed a missing file. Legacy JSON upgrades run on a private copy.
export async function migrateTeam({ filename, url, importing = false }) {
  let sqlite = new DatabaseSync(filename, { readOnly: true })
  let temporary, db
  try {
    const { user_version } = sqlite.prepare('PRAGMA user_version').get()
    if (!sqlite.prepare("SELECT 1 FROM sqlite_schema WHERE name='accounts' AND type='table'").get()) {
      throw Error('PostgreSQL: 源文件不是 SQLite 团队库')
    }
    if (user_version >= 0 && user_version < issueSchemaVersion) {
      temporary = await mkdtemp(join(tmpdir(), 'sibtrack-convert-'))
      const copy = join(temporary, 'team.sqlite')
      sqlite.prepare('VACUUM INTO ?').run(copy)
      sqlite.close()
      sqlite = null
      sqlite = new DatabaseSync(copy)
      sqlite.exec('BEGIN')
      migrateIssues(sqlite)
      sqlite.exec('COMMIT')
    } else if (user_version !== issueSchemaVersion) {
      throw Error('PostgreSQL: 不支持的 SQLite 团队库版本')
    }
    sqlite.exec('PRAGMA query_only=ON; BEGIN')
    if (sqlite.prepare('PRAGMA quick_check').get().quick_check !== 'ok' ||
        sqlite.prepare('PRAGMA foreign_key_check').get()) {
      throw Error('PostgreSQL: SQLite 完整性检查失败')
    }
    const tables = sources(sqlite)
    db = await openPostgres(url, { migrate: importing })
    return await transfer(db, tables, importing)
  } finally {
    sqlite?.close()
    await db?.close()
    if (temporary) await rm(temporary, { recursive: true, force: true, maxRetries: 3 })
  }
}
