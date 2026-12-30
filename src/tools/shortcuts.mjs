import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, statSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { postgresOptions } from '../api/postgres/connection.mjs'

const tasks = {
  dev: '开发启动，前后端一体，支持热更新',
  start: '启动构建后的完整 Web 服务',
  'start-backend': '启动独立 API',
  'start-frontend': '启动独立前端',
  'start-desktop': '构建并打开桌面端',
  release: '递增版本，发布服务端（含网页）和 Windows 安装包',
  'release desktop': '递增版本，只发布 Windows 安装包',
  'db-backup': '备份 SQLite 团队库（内联附件）',
  'db-migrate': '数据库及附件迁移',
  test: '运行 Node 测试',
  install: '按锁文件重新安装依赖（npm ci）',
  'release backend': '递增版本，只发布服务端（含网页）',
  'release clients': '发布双环境 APK、EXE 和 IPA（使用 GitHub Actions）',
  'release clients --skip-ipa': '仅本机构建双环境 APK 和 EXE',
}
const migrations = {
  init: '初始化或升级 PostgreSQL 表结构',
  import: '将 SQLite 团队库导入空的 PostgreSQL 库并核对',
  verify: '只读核对 SQLite 团队库与 PostgreSQL',
  'attachments-copy': '复制 SQLite 附件到文件系统，保留原 BLOB',
  'attachments-verify': '只读核对 SQLite 附件文件',
}

// A redirected stdin can supply several menu answers in a single chunk.
let input, lines
async function ask(label) {
  input ??= createInterface({ input: process.stdin, output: process.stdout })
  if (process.stdin.isTTY) return (await input.question(label)).trim()
  lines ??= input[Symbol.asyncIterator]()
  process.stdout.write(label)
  const { value, done } = await lines.next()
  if (done) throw Error('未收到输入，已取消。')
  return value.trim()
}

function list(items) {
  console.log(items === tasks ? '\nSibTrack | Windows 快捷操作' : '\nSibTrack | 数据库与附件迁移')
  Object.entries(items).forEach(([key, label], i) => console.log(`  ${i + 1}. ${label}  [${key}]`))
}

async function select(items) {
  list(items)
  const answer = await ask('输入序号，0 退出：')
  if (!answer || answer === '0') {
    pauseOnExit = false
    return
  }
  const key = Object.keys(items)[Number(answer) - 1]
  if (!key) throw Error('无效的序号')
  return key
}

function run(command, args, overrides = {}) {
  input?.close()
  input = undefined
  const result = spawnSync(command, args, { stdio: 'inherit', env: { ...process.env, ...overrides } })
  if (result.error) throw result.error
  if (result.status !== 0) {
    process.exitCode = result.status ?? 1
    throw Error(`命令未完成（${result.signal || result.status}），已停止后续步骤。`)
  }
}

// Only internal npm arguments go through cmd.exe. Database paths are passed directly to Node.
function npm(script, env) {
  const args = Array.isArray(script) ? script : script === 'ci' ? ['ci'] : ['run', script]
  if (process.platform === 'win32') run('cmd.exe', ['/d', '/c', 'npm.cmd', ...args], env)
  else run('npm', args, env)
}

function backup(filename) {
  const base = process.env.SIB_DB || '.data/sib.sqlite'
  if (base === ':memory:' || process.env.SIB_TEAM_POSTGRES_URL !== undefined || process.env.SIB_ATTACHMENT_ROOT)
    throw Error('此备份仅适用于带内联附件的持久化 SQLite 团队库。')
  const team = resolve(base + '.team')
  if (!existsSync(team)) throw Error('团队库不存在：' + team)
  if (!filename) {
    mkdirSync('.data/backups', { recursive: true })
    filename = '.data/backups/team-' + new Date().toISOString().replaceAll(':', '-') + '.sqlite'
  }
  console.log('团队库：' + team + '\n快照：' + resolve(filename))
  run(process.execPath, ['src/deploy/scripts/database.mjs', 'backup', resolve(filename)], {
    SIB_DB: base,
  })
}

async function migrate(action, filename) {
  if (!action) action = await select(migrations)
  if (!action) return
  if (!Object.hasOwn(migrations, action) || (action === 'init' && filename))
    throw Error('请使用 db-migrate.bat --help 查看用法。')

  console.log(migrations[action])
  const attachments = action.startsWith('attachments-')
  if (attachments) {
    const root = process.env.SIB_ATTACHMENT_ROOT
    if (!root || !isAbsolute(root)) throw Error('请将 SIB_ATTACHMENT_ROOT 设为私有目录的绝对路径。')
    console.log('附件目录：' + root)
  } else {
    if (!process.env.SIB_TEAM_POSTGRES_URL) throw Error('请先设置 SIB_TEAM_POSTGRES_URL。')
    const { host, port, database } = postgresOptions(process.env.SIB_TEAM_POSTGRES_URL)
    console.log(`PostgreSQL 目标：${host}:${port}/${database}`)
  }

  if (action !== 'init') {
    filename ??= (await ask('实际 SQLite 文件路径（不自动追加 .team）：')).replace(/^"(.*)"$/, '$1')
    if (!filename || !statSync(filename, { throwIfNoEntry: false })?.isFile())
      throw Error('请指定已有的 SQLite 文件。')
    filename = resolve(filename)
    console.log('SQLite 文件：' + filename)
  }
  if (['init', 'import', 'attachments-copy'].includes(action)) {
    const answer = await ask('请先停写并备份。确认目标无误后输入 YES 继续：')
    if (answer !== 'YES') throw Error('操作已取消，未执行迁移。')
  }
  if (attachments) {
    run(process.execPath, ['src/api/migrate-attachments.mjs', action.slice('attachments-'.length), filename])
  } else {
    run(process.execPath, ['src/api/postgres/cli.mjs', action, ...(filename ? [filename] : [])])
  }
}

async function main(task, option, file, ...extra) {
  if ([task, option].includes('--help')) {
    list(tasks)
    console.log('dev.bat [frontend|backend]   release.bat [all|backend|desktop|frontend]')
    console.log('默认同时发布服务端（含网页）和 Windows 安装包，成功后补丁版本加一。frontend 仅构建网页，不改版本。')
    console.log('升版发布同时生成签名的 .sibhot 网页和业务 API 热更新包。请保管发布私钥，切勿分发。')
    console.log('服务端生成 ZIP 和同版启动目录。发布不会重启服务；升级前请停服并备份，再运行新目录的 start.bat。')
    console.log('release.bat clients [--skip-ipa] 或 release.bat apk|exe|ipa [dev|prod] [--check] [--no-pause]')
    console.log('客户端成功后次版本加一。Windows 构建 IPA 会推送临时 GitHub 分支。')
    console.log('db-backup.bat [快照路径]   db-migrate.bat [操作] [SQLite 文件路径]')
    list(migrations)
    return
  }
  const [major, minor] = process.versions.node.split('.').map(Number)
  if (major < 22 || (major === 22 && minor < 13)) throw Error('需要 Node.js 22.13 或更高版本。')
  if (!task) {
    const choice = await select(tasks)
    if (choice) return main(...choice.split(' '))
    return
  }
  if (task === 'release' && ['clients', 'apk', 'exe', 'ipa'].includes(option)) {
    const { releaseClients } = await import('../../app-builder/build.mjs')
    const flags = [file, ...extra].filter(Boolean)
    // PowerShell's npm.ps1 may consume "--" and forward these switches as npm_config_*.
    if (process.env.npm_lifecycle_event === 'release:clients') {
      if (process.env.npm_config_check && !flags.includes('--check')) flags.push('--check')
      if (process.env.npm_config_skip_ipa && !flags.includes('--skip-ipa')) flags.push('--skip-ipa')
    }
    if (option !== 'clients' && !flags.some(arg => !arg.startsWith('-')) && pauseOnExit) {
      const answer = await ask('选择环境 D 测试服 / P 正式服（默认 D）：')
      if (!/^[dp]?$/i.test(answer)) throw Error('无效的环境。')
      flags.push(answer.toLowerCase() === 'p' ? 'prod' : 'dev')
    }
    input?.close()
    input = undefined
    return releaseClients(option, flags, npm)
  }
  if (extra.length || (file !== undefined && task !== 'db-migrate')) throw Error('参数过多。')
  if (task === 'db-migrate') return migrate(option, file)
  if (task === 'db-backup') return backup(option)

  const apiHost = 'http://127.0.0.1:' + (process.env.PORT || 18423)
  const webHost = 'http://127.0.0.1:' + (process.env.SIB_WEB_PORT || 18429)
  const cors = !process.env.HOST || ['127.0.0.1', 'localhost', '::1'].includes(process.env.HOST)
    ? { SIB_CORS_ORIGINS: process.env.SIB_CORS_ORIGINS ?? webHost }
    : {}
  switch ([task, option].filter(Boolean).join(' ')) {
    case 'install': return npm('ci')
    case 'test': return npm('test')
    case 'dev': return npm('dev')
    case 'dev frontend':
      return npm('dev:frontend', process.env.PORT ? { VITE_API_HOST: process.env.VITE_API_HOST ?? apiHost } : {})
    case 'dev backend': return npm('dev:backend', cors)
    case 'start-backend': return npm('start:backend', cors)
    case 'start-desktop': return npm('desktop')
    case 'start':
    case 'start-frontend':
      if (!existsSync('dist/index.html')) npm('build:frontend')
      if (task === 'start') return npm('start')
      return npm('start:frontend', { SIB_API_HOST: process.env.SIB_API_HOST ?? apiHost })
    case 'release frontend': return npm('build:frontend')
    case 'release':
    case 'release all':
    case 'release backend':
    case 'release desktop': {
      const { release } = await import('./release.mjs')
      return release(option || 'all', npm)
    }
    default: throw Error('未知命令或参数。请运行 menu.bat --help 查看用法。')
  }
}

const args = process.argv.slice(2)
let pauseOnExit = process.stdin.isTTY && process.stdout.isTTY && !process.env.SIB_NO_PAUSE &&
  (args.length < 2 || (args.length === 2 && ['clients', 'apk', 'exe', 'ipa'].includes(args[1]))) &&
  !args.includes('--help')
try {
  await main(...args)
} catch (error) {
  console.error('[SibTrack] ' + error.message)
  process.exitCode ||= 1
} finally {
  if (pauseOnExit) await ask('按回车键关闭窗口。')
  input?.close()
}
