import process from 'node:process'
import { db } from '@stacksjs/database'
import { Schedule, schedule } from '@stacksjs/scheduler'
import { syncDueConnections } from './Services/GitHub/sync'
import { assertGitHubKey } from './Support/crypto'

export default function (): void {
  if (process.env.APP_ENV === 'production' || process.env.NODE_ENV === 'production')
    assertGitHubKey()
  new Schedule(async () => {
    const result = await syncDueConnections()
    if (!result.ok)
      throw new Error(`GitHub sync failed for ${result.failedConnections} connection(s)`)
  }).withName('github-auto-sync').withoutOverlapping().everyMinute()

  new Schedule(async () => {
    await db.unsafe('DELETE FROM cli_connect_sessions WHERE expires_at <= ?', [Date.now()])
  }).withName('expire-cli-connect-sessions').withoutOverlapping().everyFiveMinutes()
}

process.on('SIGINT', () => {
  schedule.gracefulShutdown().then(() => process.exit(0))
})
