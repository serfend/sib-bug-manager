import { join } from 'node:path'
import { launchServer } from '../deploy/server/launch.mjs'
import { webFrontend } from './host.mjs'

const dist = join(import.meta.dirname, 'dist')
launchServer(webFrontend(undefined, { dist }), dist).catch((error) => {
  console.error('[SibTrack] ' + error.message)
  process.exitCode = 1
})
