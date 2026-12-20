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

  new Schedule(async () => {
    const now = new Date().toISOString()
    const cutoff30d = new Date(Date.now() - 30 * 86400_000).toISOString()
    try {
      await db.unsafe('DELETE FROM github_webhook_deliveries WHERE received_at < ?', [cutoff30d])
      await db.unsafe('DELETE FROM magic_link_tokens WHERE expires_at < ?', [now])
      await db.unsafe('UPDATE cards SET snoozed_until = NULL WHERE snoozed_until IS NOT NULL AND snoozed_until <= ?', [now])
      await db.unsafe('UPDATE inbox_item_states SET snoozed_until = NULL WHERE snoozed_until IS NOT NULL AND snoozed_until <= ?', [now])
    }
    catch {}
  }).withName('projectshq-maintenance-sweep').withoutOverlapping().hourly()
}

process.on('SIGINT', () => {
  schedule.gracefulShutdown().then(() => process.exit(0))
})
