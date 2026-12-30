import { isMailAddress } from './mail-address.mjs'

// Even an uncompressible RGBA thumbnail fits the 128 KiB JSON request limit.
export const avatarSide = 144

export const profileFields = {
  department: { label: '部门', max: 40 },
  position: { label: '职位', max: 40 },
  email: { label: '联系邮箱', max: 254 },
  phone: { label: '联系电话', max: 32 },
  bio: { label: '个人简介', max: 200 },
}

export function profileError(key, value) {
  const { label, max } = profileFields[key]
  if (typeof value !== 'string' || value.length > max ||
    /[\u0000-\u0009\u000b-\u001f\u007f]/.test(value) || (key !== 'bio' && value.includes('\n'))) {
    return label + '格式不正确，最多 ' + max + ' 个字符'
  }
  const text = value.trim()
  if (!text) return
  if (key === 'email' && !isMailAddress(text)) return '请输入有效的联系邮箱'
  if (key === 'phone' && (!/^\+?[\d ()-]+$/.test(text) || text.replace(/\D/g, '').length < 3))
    return '请输入有效的联系电话，可包含区号、空格和短横线'
}
