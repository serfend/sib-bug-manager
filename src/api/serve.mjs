import { startService } from './service.mjs'
import { createFeishuNotifier } from './notifications/feishu.mjs'

export async function serve(frontend) {
  const name = frontend ? 'SibTrack' : 'SibTrack API'
  try {
    const { url, close } = await startService({
      host: process.env.HOST || '127.0.0.1',
      port: Number(process.env.PORT || 18423),
      filename: process.env.SIB_DB || '.data/sib.sqlite',
      teamPostgresUrl: process.env.SIB_TEAM_POSTGRES_URL,
      issueNotifications: createFeishuNotifier(process.env.SIB_FEISHU_BOTS),
      allowedOrigins: process.env.SIB_CORS_ORIGINS,
      frontend,
    })
    function stop() {
      process.off('SIGINT', stop)
      process.off('SIGTERM', stop)
      return close({ drain: true })
    }
    process.once('SIGINT', stop)
    process.once('SIGTERM', stop)
    console.log(name + ': ' + url)
    return url
  } catch (error) {
    console.error(name + ' 启动失败：' + error.message)
    process.exitCode = 1
  }
}
