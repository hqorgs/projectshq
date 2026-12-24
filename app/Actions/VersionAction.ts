import { Action } from '@stacksjs/actions/runtime'
import process from 'node:process'
import pkg from '../../package.json'

export default new Action({
  name: 'VersionAction',
  description: 'GET /version',
  method: 'GET',

  handle() {
    return new Response(JSON.stringify({
      name: 'projectshq',
      version: String(pkg.version || '1.0.0'),
      releaseSha: process.env.RELEASE_SHA || process.env.GITHUB_SHA || null,
      environment: process.env.APP_ENV || process.env.NODE_ENV || 'local',
      minDesktopVersion: '1.0.0',
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    })
  },
})
