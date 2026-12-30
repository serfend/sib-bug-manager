type Deployment = 'server' | 'desktop'
export type Status = {
  enabled: boolean; version: string; base: string; warning?: string
  deployment?: Deployment; apiEnabled?: boolean; apiActive?: boolean
}
export type Review = Status & {
  target: string; reasons: string[]; token?: string; apiChanged?: boolean
}
export type Selection = {
  review?: Review
  folder?: { total: number; path?: string; fullTarget?: string; skipped: { path: string; reason: string }[] }
}

export const maxSize = 16 * 1024 * 1024
export const isPackage = (file: File) => file.name.toLowerCase().endsWith('.sibhot')
export class PackageError extends Error {}

const newer = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true }) > 0

// Existing hosts return localized reasons, not codes. Only a newer verified release
// can be a full upgrade; never recommend the installer for a downgrade.
export function fullUpgrade(review?: Review) {
  if (review && !review.token && review.reasons.length && newer(review.target, review.version))
    return review.target
}

export async function scanFolder(
  files: File[],
  inspect: (file: File) => Promise<Review>,
  progress: (message: string) => void,
): Promise<Selection> {
  // Standard release names put the likely winner last, often saving a second upload.
  const packages = files.filter(isPackage).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))
  if (!packages.length) throw Error('所选文件夹及子文件夹中没有 .sibhot 热更新包。')

  const skipped = []
  let best: { file: File; review: Review } | undefined
  let fullTarget: string | undefined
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
        if (target && (!fullTarget || newer(target, fullTarget))) fullTarget = target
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
  return {
    review: best?.review,
    folder: { total: packages.length, skipped, fullTarget: best ? undefined : fullTarget,
      path: best?.file.webkitRelativePath || best?.file.name },
  }
}
