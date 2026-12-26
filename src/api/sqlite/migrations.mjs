// @ts-check
/** @import { DatabaseSync } from 'node:sqlite' */

/**
 * The caller owns one transaction for the whole upgrade and workspace bootstrap.
 * @param {DatabaseSync} db
 * @param {readonly ((db: DatabaseSync) => void)[]} migrations
 */
export function applyMigrations(db, migrations) {
  if (db.isTransaction === false) throw Error('缺陷迁移必须在事务内运行')
  const version = db.prepare('PRAGMA user_version').get()?.user_version
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 0 || version > migrations.length) {
    throw Error(`不支持的 SQLite 数据库版本：${version}`)
  }
  for (let i = version; i < migrations.length; i++) {
    migrations[i](db)
    db.exec(`PRAGMA user_version=${i + 1}`)
  }
}
