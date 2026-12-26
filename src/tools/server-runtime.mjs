import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { path7za } from '7zip-bin'

// Update the archive and digest together from https://nodejs.org/dist/v22.24.0/SHASUMS256.txt.
const version = 'v22.24.0'
const digest = '4263b6f719b291ceec663d4416100e745429f3981e76eb97d362409e635e3366'
const name = `node-${version}-win-x64`
const url = `https://nodejs.org/dist/${version}/${name}.zip`
const archive = join('node_modules/.cache/sibtrack', name + '.zip')
const output = process.argv[2] || 'release/runtime'

async function prepare() {
  const cached = existsSync(archive)
  let bytes
  if (cached) {
    bytes = readFileSync(archive)
  } else {
    console.log('下载 Windows 运行时：' + url)
    const response = await fetch(url, { signal: AbortSignal.timeout(120000) })
    if (!response.ok) throw Error('HTTP ' + response.status)
    bytes = Buffer.from(await response.arrayBuffer())
  }
  if (createHash('sha256').update(bytes).digest('hex') !== digest)
    throw Error('Node.js 压缩包 SHA-256 不匹配，已停止打包。')
  if (!cached) {
    mkdirSync(dirname(archive), { recursive: true })
    writeFileSync(archive, bytes)
  }
  execFileSync(path7za, ['e', '-y', '-o' + output, archive, name + '/node.exe', name + '/LICENSE'])
  for (const file of ['node.exe', 'LICENSE']) {
    if (!existsSync(join(output, file))) throw Error('缺少运行时文件：' + file)
  }
}

try {
  await prepare()
} catch (error) {
  console.error(error.message)
  console.error(`可从 ${url} 获取原始 ZIP，放到 ${archive} 后重试。`)
  process.exitCode = 1
}
