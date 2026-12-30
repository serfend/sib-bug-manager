// @ts-check
export const loginCodeMinutes = 5
export const loginResendSeconds = 60

/** @param {string} value */
export function hostname(value) {
  return value.length <= 253 && value.split('.').every((label) =>
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
}

/** @param {unknown} value @returns {value is string} */
export function isMailAddress(value) {
  if (typeof value !== 'string' || value.length > 254) return false
  const [local, domain, extra] = value.split('@')
  return extra === undefined && !!domain && domain.includes('.') && hostname(domain) &&
    local.length <= 64 && /^[a-z0-9!#$%&'*+/=?^_\x60{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_\x60{|}~-]+)*$/i.test(local)
}
