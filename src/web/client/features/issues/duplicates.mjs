/** @param {string} title */
export function titleProfile(title) {
  const text = title.toLowerCase().replace(/[\s\p{P}]/gu, '')
  const chars = [...text]
  if (chars.length < 3) return null
  const pairs = new Map()
  for (let i = 1; i < chars.length; i++) {
    const pair = chars[i - 1] + chars[i]
    pairs.set(pair, (pairs.get(pair) ?? 0) + 1)
  }
  return { text, pairs, count: chars.length - 1 }
}

/**
 * @param {ReturnType<typeof titleProfile>} a
 * @param {ReturnType<typeof titleProfile>} b
 */
export function profileSimilarity(a, b) {
  if (!a || !b) return 0
  if (a.text === b.text) return 1
  // Dice overlap counts each occurrence at most once on either side.
  let common = 0
  for (const [pair, count] of a.pairs) common += Math.min(count, b.pairs.get(pair) ?? 0)
  return (2 * common) / (a.count + b.count)
}

/** @param {import('../../core/workspace').Issue[]} issues */
export function duplicateCandidates(issues) {
  const candidates = []
  for (const issue of issues) {
    if (issue.duplicateOf) continue
    const profile = titleProfile(issue.title)
    if (profile) candidates.push({ issue, profile })
  }
  return candidates
}

/**
 * @param {ReturnType<typeof titleProfile>} query
 * @param {ReturnType<typeof duplicateCandidates>} candidates
 */
export function duplicateMatches(query, candidates) {
  if (!query) return []
  const matches = []
  for (const { issue, profile } of candidates) {
    const score = profileSimilarity(query, profile)
    if (score > 0.48) matches.push({ issue, score, exact: profile.text === query.text })
  }
  // Different titles can have identical bigram counts.
  matches.sort((a, b) => Number(b.exact) - Number(a.exact) || b.score - a.score || b.issue.id - a.issue.id)
  return matches.slice(0, 3).map(({ issue }) => issue)
}
