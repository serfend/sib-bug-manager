type Deployment = 'server' | 'desktop'
export type Status = {
  enabled: boolean; version: string; base: string; warning?: string
  deployment?: Deployment; apiEnabled?: boolean; apiActive?: boolean
  manualReason?: 'postgres' | 'memory' | 'launcher'
  installation?: { id: string; target: string; state: 'installed' | 'rolledBack' | 'backupFailed' | 'cancelled' }
}
export type Review = Status & {
  target: string; reasons: string[]; token?: string; fullToken?: string; apiChanged?: boolean
  serverChanged?: boolean; desktopChanged?: boolean
  installers?: Partial<Record<Deployment, { size: number; sha256: string }>>
}
type Match = { file?: File; problem?: string }
export type Selection = {
  review?: Review
  full?: Review
  match?: Match
  folder?: { total: number; path?: string; skipped: { path: string; reason: string }[] }
}

export const maxSize = 16 * 1024 * 1024
export const isPackage = (file: File) => file.name.toLowerCase().endsWith('.sibhot')
export class PackageError extends Error {}

const newer = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true }) > 0

// Existing hosts return localized reasons, not codes. Only a newer verified release
// can be a full upgrade; never recommend the installer for a downgrade.
export function fullUpgrade(review?: Review) {
  if (review && (review.fullToken || (!review.token && review.reasons.length)) && newer(review.target, review.version))
    return review
}

export const installerName = (version: string, mode: Deployment) => mode === 'desktop'
  ? 'SibTrack-Setup-' + version + '-x64.exe' : 'SibTrack-Server-' + version + '.zip'

// Matching is local. Only the separate, confirmed install action may send the file.
export async function matchInstaller(files: File[], review: Review, progress: (value: string) => void,
  signal: AbortSignal): Promise<Match> {
  const mode = review.deployment ?? 'server'
  const name = installerName(review.target, mode)
  const candidates = files.filter(file => file.name.toLowerCase() === name.toLowerCase() && file.size)
    .sort((a, b) => a.webkitRelativePath.length - b.webkitRelativePath.length)
  if (!candidates.length) return { problem: '未找到同版' + (mode === 'desktop' ? '安装程序。' : '服务端 ZIP。') }
  const expected = review.installers?.[mode]
  if (!expected) return { problem: '仅文件名匹配，发布清单缺少此包的签名摘要，无法验证。', file: candidates[0] }
  if (!crypto.subtle) return { problem: '请使用 HTTPS 或本机地址验证完整包。' }
  if (expected.size > 512 * 1024 * 1024) return { problem: '完整包超过 512 MB，请离线核验。' }
  progress('正在本机核验完整包…')
  for (const file of candidates) {
    signal.throwIfAborted()
    if (file.size !== expected.size) continue
    let hash: ArrayBuffer
    try {
      hash = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
    } catch {
      continue // The folder may contain another readable copy of this release.
    }
    signal.throwIfAborted()
    const hex = Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('')
    if (hex === expected.sha256) return { file }
  }
  return { problem: '同名文件与签名清单不符或无法读取，请重新获取完整包。' }
}

export async function scanFolder(
  files: File[],
  inspect: (file: File) => Promise<Review>,
  progress: (message: string) => void,
  signal: AbortSignal,
): Promise<Selection> {
  // Standard release names put the likely winner last, often saving a second upload.
  const packages = files.filter(isPackage).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))
  if (!packages.length) throw Error('所选文件夹及子文件夹中没有 .sibhot 热更新包。')

  const skipped = []
  let best: { file: File; review: Review } | undefined
  let full: Review | undefined
  let last: Review | undefined
  for (const [index, file] of packages.entries()) {
    const path = file.webkitRelativePath || file.name
    if (!file.size || file.size > maxSize) {
      skipped.push({ path, reason: file.size ? '更新包超过 16 MB。' : '更新包为空。' })
      continue
    }
    progress(`正在检查更新包 ${index + 1} / ${packages.length}`)
    try {
      last = await inspect(file)
      if (!last.token || last.reasons.length) {
        const target = fullUpgrade(last)
        if (target && (!full || newer(target.target, full.target))) full = target
        skipped.push({ path, reason: last.reasons.join(' ') || '未通过检查。' })
      } else if (!best || newer(last.target, best.review.target)) {
        best = { file, review: last }
      }
    } catch (error) {
      // Only skip package-specific failures. A lost session or connection stops the scan.
      if (!(error instanceof PackageError)) throw error
      skipped.push({ path, reason: error.message })
    }
  }

  // The server retains only the most recent inspection, including incompatible releases.
  if (best && best.review !== last) {
    progress('正在复核最新可用版本…')
    const review = await inspect(best.file)
    if (!review.token || review.reasons.length || review.target !== best.review.target)
      throw Error('更新包或当前版本已变化，请重新选择文件夹。')
    best.review = review
  }
  if (full && best && !newer(full.target, best.review.target)) full = undefined
  if (!full && best?.review.fullToken) full = best.review
  const match = full && await matchInstaller(files, full, progress, signal)
  return {
    review: best?.review, full, match,
    folder: { total: packages.length, skipped,
      path: best?.file.webkitRelativePath || best?.file.name },
  }
}
