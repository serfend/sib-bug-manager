import { openPostgres } from './connection.mjs'
import { migrateTeam } from './import.mjs'

async function main([action, filename, ...extra]) {
  const url = process.env.SIB_TEAM_POSTGRES_URL
  if (action === 'init' && !filename) {
    const db = await openPostgres(url)
    await db.close()
    console.log('PostgreSQL: SibTrack 表结构已就绪')
    return
  }
  if (!['import', 'verify'].includes(action) || !filename || extra.length) {
    throw Error('PostgreSQL: 用法 init 或 import|verify <SQLite 团队库路径>')
  }
  const counts = await migrateTeam({ filename, url, importing: action === 'import' })
  console.log('PostgreSQL: ' + (action === 'import' ? '导入并' : '') + '核对成功', JSON.stringify(counts))
}

main(process.argv.slice(2)).catch((err) => {
  console.error(err.message.startsWith('PostgreSQL: ') ? err.message : 'SQLite: 无法读取或核对团队库及附件')
  process.exitCode = 1
})
