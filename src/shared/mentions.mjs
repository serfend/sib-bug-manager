// @ts-check

// The picker can append @name directly to Chinese text, but not to an email-like prefix.
/** @param {string} text */
function canMentionAfter(text) {
  return !text || (/[\s\p{P}\p{Script=Han}]$/u.test(text) && !/[_@-]$/.test(text))
}

/** @param {string} text @param {string} name */
export function appendMention(text, name) {
  return text + (canMentionAfter(text) ? '@' : ' @') + name + ' '
}

/** @param {string | undefined} text @param {string} name */
export function mentions(text, name) {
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
