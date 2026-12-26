import { existsSync, linkSync, mkdtempSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

function verify(file) {
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    const rows = db.prepare('PRAGMA integrity_check').all()
    if (rows.length !== 1 || rows[0].integrity_check !== 'ok') throw new Error('Integrity check failed')
    const hasTable = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?")
    for (const table of ['workspace', 'accounts', 'issues', 'attachments']) {
      if (!hasTable.get(table)) throw new Error('Not a SibTrack team database: missing ' + table)
    }
    if (hasTable.get('attachment_files') && db.prepare('SELECT 1 FROM attachment_files LIMIT 1').get()) {
      throw new Error('External attachments need a coordinated file and database backup')
    }
  } finally {
    db.close()
  }
}

function snapshot(source, target) {
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    if (existsSync(target + suffix)) throw new Error('Refusing to overwrite: ' + target + suffix)
  }
  const dir = mkdtempSync(join(dirname(target), '.sibtrack-'))
  const temp = join(dir, 'snapshot.sqlite')
  try {
    const db = new DatabaseSync(source, { readOnly: true })
    try {
      db.exec('PRAGMA busy_timeout=5000')
      db.prepare('VACUUM INTO ?').run(temp)
    } finally {
      db.close()
    }
    verify(temp)
    // Publish a complete snapshot without replacing a concurrent writer's file.
    linkSync(temp, target)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const [command, path, ...extra] = process.argv.slice(2)
try {
  if (!['backup', 'verify', 'restore'].includes(command) || !path || extra.length) {
    throw new Error('Usage: node database.mjs backup|verify|restore <snapshot.sqlite>')
  }
  process.umask(0o077)
  const file = resolve(path)
  if (command === 'verify') {
    verify(file)
  } else {
    if (process.env.SIB_TEAM_POSTGRES_URL || process.env.SIB_ATTACHMENT_ROOT) {
      throw new Error('Only SQLite with inline attachments is supported')
    }
    if (!process.env.SIB_DB || process.env.SIB_DB === ':memory:') {
      throw new Error('Set SIB_DB to the persistent database base path')
    }
    const team = resolve(process.env.SIB_DB + '.team')
    if (command === 'backup') snapshot(team, file)
    else {
      verify(file)
      snapshot(file, team)
    }
  }
  console.log('SibTrack ' + command + ': OK')
} catch (error) {
  console.error('SibTrack database:', error.message)
  process.exitCode = 1
}
