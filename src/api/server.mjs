import { startService } from './service.mjs'

startService({
  host: process.env.HOST || '127.0.0.1',
  port: Number(process.env.PORT || 18423),
  filename: process.env.SIB_DB || '.data/sib.sqlite',
  teamPostgresUrl: process.env.SIB_TEAM_POSTGRES_URL,
  allowedOrigins: process.env.SIB_CORS_ORIGINS,
}).then(({ url, close }) => {
  function stop() {
    process.off('SIGINT', stop)
    process.off('SIGTERM', stop)
    return close({ drain: true })
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  console.log('SibTrack API: ' + url)
}).catch((error) => {
  console.error('SibTrack API 启动失败：' + error.message)
  process.exitCode = 1
})
