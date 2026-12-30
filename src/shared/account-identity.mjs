export const loginId = (value) => typeof value === 'string' ? value.trim().toLowerCase() : ''
export const validLogin = (login) => /^[a-z0-9_.@-]{3,80}$/.test(login)
export const validName = (name) => typeof name === 'string' && name.trim().length > 0 &&
  name.trim().length <= 18 && !/[\u0000-\u001f\u007f]/.test(name.trim())

export const nameHint = '姓名需为 1 到 18 个字符，不能包含换行或控制字符'
export const loginHint = '账号请使用 3 到 80 位字母、数字或 . _ - @'
