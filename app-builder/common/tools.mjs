import { existsSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

// A portable tools directory is optional; installed SDKs work without it.
export const tools = resolve(process.env.SIB_BUILDER_TOOLS || 'app-builder/.tools')

export function portableTool(folder, executable) {
  const root = join(tools, folder)
  if (!existsSync(root)) return
  const versions = readdirSync(root).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
  for (const version of versions) {
    const path = join(root, version, 'bin', executable + (process.platform === 'win32' ? '.exe' : ''))
    if (existsSync(path)) return path
  }
}
