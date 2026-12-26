import { startFrontend } from './host.mjs'

const web = await startFrontend({
  port: Number(process.env.SIB_WEB_PORT || 18429),
  apiHost: process.env.SIB_API_HOST,
})
console.log('SibTrack Web: ' + web.url)
