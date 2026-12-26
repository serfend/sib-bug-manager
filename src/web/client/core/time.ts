export function relative(time: number) {
  const mins = Math.floor((Date.now() - time) / 60000)
  if (mins < 1) return '刚刚'
  if (mins < 60) return mins + ' 分钟前'
  if (mins < 1440) return Math.floor(mins / 60) + ' 小时前'
  if (mins < 10080) return Math.floor(mins / 1440) + ' 天前'
  return new Date(time).toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' })
}
export const stamp = (time: number) => new Date(time).toLocaleString('zh-CN', { hour12: false })
