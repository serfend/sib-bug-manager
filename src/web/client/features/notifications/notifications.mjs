import { issueKey } from '../../../../shared/workspace.mjs'

// The picker can append @name directly to Chinese text, but not to an email-like prefix.
function canMentionAfter(text) {
  return !text || (/[\s\p{P}\p{Script=Han}]$/u.test(text) && !/[_@-]$/.test(text))
}

export function appendMention(text, name) {
  return text + (canMentionAfter(text) ? '@' : ' @') + name + ' '
}

function mentions(text, name) {
  if (!text || !name) return false
  const token = '@' + name
  for (let at = text.indexOf(token); at !== -1; at = text.indexOf(token, at + 1)) {
    if (!canMentionAfter(text.slice(0, at))) continue
    const rest = text.slice(at + token.length)
    // A period or hyphen can continue a name or domain instead of ending a mention.
    if (/^(?:_|[.-][\p{L}\p{N}])/u.test(rest)) continue
    if (!rest || /^[\s\p{P}]/u.test(rest)) return true
  }
  return false
}

export function relevance(issue, event, member) {
  if (event.user === member.id) return
  if (mentions(event.text, member.name)) return 'mention'
  if (issue.owner === member.id || issue.reporter === member.id || issue.followers.includes(member.id)) {
    return 'related'
  }
}

export function relevant(issue, event, member) {
  return !!relevance(issue, event, member)
}

// The store only appends history. Track all issues, including unrelated ones, so that
// assigning/following an existing issue never sends notifications for old comments.
export function advance(previous, workspace, member, { mode, preview }) {
  const cursor = {
    actor: member.id,
    counts: new Map(),
    projects: new Set(workspace.projects.map((p) => p.id)),
  }
  const changes = []
  for (const issue of workspace.issues) {
    cursor.counts.set(issue.id, issue.history.length)
    if (mode === 'off' || previous?.actor !== member.id || !previous.projects.has(issue.project)) continue
    const start = previous.counts.get(issue.id) ?? 0
    for (const event of issue.history.slice(start)) {
      const reason = relevance(issue, event, member)
      if (!reason) continue
      const mentioned = reason === 'mention'
      const assigned = event.assignedTo === member.id
      if (mode === 'direct' && !mentioned && !assigned) continue
      changes.push({ issue, event, mentioned, assigned })
    }
  }
  if (!changes.length) return { cursor }
  const { issue, event, mentioned, assigned } = changes.at(-1)
  const author = workspace.members.find((m) => m.id === event.user)?.name || '团队成员'
  const subject = assigned
    ? '将缺陷分配给你'
    : mentioned
      ? '在评论中提到了你'
      : event.text
        ? '发表了评论'
        : event.action
  const message = {
    actor: member.id,
    issue: changes.length === 1 ? issue.id : 0,
    title: 'SibTrack · 新消息',
    body: changes.length + ' 条缺陷动态，点击查看',
  }
  if (preview && changes.length === 1) {
    message.title = issueKey(issue.id) + ' · ' + author + ' ' + subject
    message.body = issue.title
  }
  return { cursor, message }
}
