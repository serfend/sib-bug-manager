import { join } from 'node:path'
import express from 'express'
import { launchServer } from '../deploy/server/launch.mjs'
import { webFrontend } from './host.mjs'

const dist = join(import.meta.dirname, 'dist')
launchServer(webFrontend(express.static(dist)), dist).catch((error) => {
  console.error('[SibTrack] ' + error.message)
  process.exitCode = 1
})
