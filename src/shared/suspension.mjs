// @ts-check
export const defaultReminderDays = Object.freeze([7, 15, 31])
export const maxReminders = 8
export const lastReminderDay = 3650

/** Offsets always refer to the start of this suspension, not the previous reminder.
 * @param {number} since @param {number} day */
export const reminderTime = (since, day) => since + day * 86400000

/** @param {number[]} days @param {number} since @param {number} now */
export function reminderError(days, since, now) {
  if (!Array.isArray(days) || days.length > maxReminders) return '最多设置 ' + maxReminders + ' 次提醒'
  for (const [index, day] of days.entries()) {
    if (!Number.isInteger(day) || day < 1 || day > lastReminderDay) return '请输入 1 至 ' + lastReminderDay + ' 的整数天数'
    if (index && day <= days[index - 1]) return '提醒天数须从小到大排列，不能重复'
    if (reminderTime(since, day) <= now) return '第 ' + day + ' 天已过，请选择未来的提醒时间'
  }
  return ''
}
