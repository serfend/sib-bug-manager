const MB = 1024 * 1024
export const evidenceLimits = { count: 10, file: 5 * MB, log: 512 * 1024, run: 20 * MB, project: 500 * MB }

// Hide the remainder of a credential line, including quoted values, spaces and cookie attributes.
const credentials = /(?:authorization|cookie|password|passwd|pwd|passphrase|secret(?:[-_ ]?key)?|token|api[-_ ]?key|access[-_ ]?key(?:[-_ ]?id)?|session[-_ ]?id|密码|口令|密钥|令牌)["']?[ \t]*[:=][^\r\n]*/gi
const bearer = /\b(?:bearer|basic)[ \t]+[a-z0-9._~+/=-]+/gi
const email = /[\w.+-]{1,64}@[\w.-]{1,253}\.[a-z]{2,63}/gi
const phone = /(?<!\d)(?:\+?86[- ]?)?1[3-9]\d[- ]?\d{4}[- ]?\d{4}(?!\d)/g
const jwt = /(?<![\w-])eyJ[\w-]+\.[\w-]+\.[\w-]+/g

/** @param {string} value */
export function maskEvidenceLog(value) {
  const masked = value.replace(credentials, '[凭据已遮盖]').replace(bearer, '[认证已遮盖]')
    .replace(jwt, '[令牌已遮盖]').replace(phone, '[手机已遮盖]')
  return masked.includes('@') ? masked.replace(email, '[邮箱已遮盖]') : masked
}
