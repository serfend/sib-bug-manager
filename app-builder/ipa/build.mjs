import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { packageIpa } from './package.mjs'
import { portableTool } from '../common/tools.mjs'

const workflow = '.github/workflows/sibtrack-ipa.yml'

// A separate repository with an explicit allowlist keeps the working tree, signing keys
// and unrelated uncommitted changes out of the temporary GitHub branch.
export function prepareJob(dir, clients) {
  mkdirSync(join(dir, '.github/workflows'), { recursive: true })
  copyFileSync(workflow, join(dir, workflow))
  for (const file of ['SibTrack.swift', 'package.mjs'])
    copyFileSync(join(import.meta.dirname, file), join(dir, file))
  const jobs = clients.map(({ profile, name, ios, serverUrl, version, buildNumber, base }) => {
    copyFileSync(`app-builder/common/icons/${profile}.png`, join(dir, profile + '.png'))
    return { profile, name, ios, serverUrl, version, buildNumber, base }
  })
  writeFileSync(join(dir, 'clients.json'), JSON.stringify(jobs))
}

function runGitHub(dir, stage, clients) {
  const origin = execFileSync('git', ['remote', 'get-url', 'origin'], { encoding: 'utf8' }).trim()
  const repo = /^(?:https:\/\/github\.com\/|git@github\.com:)([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(origin)?.[1]
  if (!repo) throw Error('IPA 远程构建需要 GitHub origin。')
  const cli = portableTool('github-cli', 'gh') || 'gh'
  const gh = (...args) => execFileSync(cli, [...args, '--repo', repo], { encoding: 'utf8', timeout: 120000 })
  const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'inherit', timeout: 120000 })
  gh('run', 'list', '--limit', '1', '--json', 'databaseId')
  const branch = 'app-builder-ci/' + randomUUID()
  git('init', '--quiet')
  git('add', '--force', '--', workflow, 'SibTrack.swift', 'package.mjs', 'clients.json',
    ...clients.map(c => c.profile + '.png'))
  git('-c', 'user.name=SibTrack Builder', '-c', 'user.email=builder@users.noreply.github.com',
    'commit', '--quiet', '-m', 'Build unsigned SibTrack IPA')
  console.log(`推送临时 iOS 构建分支：${repo} ${branch}`)
  git('push', origin, 'HEAD:refs/heads/' + branch)
  try {
    const until = Date.now() + 25 * 60_000
    while (Date.now() < until) {
      const runs = JSON.parse(gh('run', 'list', '--branch', branch, '--event', 'push',
        '--json', 'databaseId,status,conclusion,workflowName,url'))
      const run = runs.find(item => item.workflowName === 'SibTrack IPA')
      if (run?.status === 'completed') {
        if (run.conclusion !== 'success') throw Error('IPA 构建失败：' + run.url)
        const download = join(stage, 'download')
        gh('run', 'download', String(run.databaseId), '--name', 'sibtrack-ipa', '--dir', download)
        for (const { base } of clients)
          copyFileSync(join(download, base + '.ipa'), join(stage, base + '.ipa'))
        return
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10000)
    }
    throw Error('等待 GitHub Actions 构建 IPA 超时。')
  } finally {
    git('push', origin, '--delete', branch)
  }
}

export function buildIpa(stage, clients) {
  const dir = join(stage, 'ios')
  prepareJob(dir, clients)
  if (process.platform === 'darwin') packageIpa(dir, stage)
  else runGitHub(dir, stage, clients)
}
