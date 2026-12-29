import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'

// Never derive an SMTP key from the database itself or the session cookie.
export function mailKey(filename, configured) {
  if (configured !== undefined) {
    if (/^[a-f0-9]{64}$/i.test(configured)) return Buffer.from(configured, 'hex')
    console.warn('邮件通知：SIB_MAIL_KEY 格式无效，已停用')
    return
  }
  if (!filename) return // PostgreSQL instances must share the same deployment key.
  if (filename === ':memory:') return randomBytes(32)
  const path = filename + '.mail-key'
  try {
    try {
      writeFileSync(path, randomBytes(32), { flag: 'wx', mode: 0o600 })
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
    const key = readFileSync(path)
    if (key.length === 32) return key
  } catch {}
  console.warn('邮件通知：无法使用本地邮箱密钥，已停用')
}
