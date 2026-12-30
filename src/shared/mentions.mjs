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

/** @param {string} text @param {string[]} names Longest names first. */
export function* mentionRanges(text, names) {
  for (let at = text.indexOf('@'); at !== -1; at = text.indexOf('@', at + 1)) {
    if (!canMentionAfter(text.slice(0, at))) continue
    for (const name of names) {
      if (!name || !text.startsWith(name, at + 1)) continue
      const end = at + name.length + 1
      const rest = text.slice(end)
      // A period or hyphen can continue a name or domain instead of ending a mention.
      if (/^(?:_|[.-][\p{L}\p{N}])/u.test(rest) || (rest && !/^[\s\p{P}]/u.test(rest))) continue
      yield { start: at, end }
      at = end - 1
      break
    }
  }
}

/** @param {string | undefined} text @param {string} name */
export function mentions(text, name) {
  return !!text && !mentionRanges(text, [name]).next().done
}
