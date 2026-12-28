import process from 'node:process'
import { db } from '@stacksjs/database'
import { Schedule, schedule } from '@stacksjs/scheduler'
import { syncDueConnections } from './Services/GitHub/sync'
import { assertGitHubKey } from './Support/crypto'
import { drainWorkspaceStreams, setWorkspaceWebhookFanout } from './Support/events'
import { sweepExpiredRows } from './Support/maintenance'
import { dispatchWorkspaceWebhooks, drainWorkspaceWebhooks } from './Support/webhooks'

export default function (): void {
  if (process.env.APP_ENV === 'production' || process.env.NODE_ENV === 'production')
    assertGitHubKey()
  // This is a process of its own: without this, a sync it runs reaches no workspace webhook.
  setWorkspaceWebhookFanout(dispatchWorkspaceWebhooks)
  new Schedule(async () => {
    const result = await syncDueConnections()
    if (!result.ok)
      throw new Error(`GitHub sync failed for ${result.failedConnections} connection(s)`)
  }).withName('github-auto-sync').withoutOverlapping().everyMinute()

  new Schedule(async () => {
    await db.unsafe('DELETE FROM cli_connect_sessions WHERE expires_at <= ?', [Date.now()])
  }).withName('expire-cli-connect-sessions').withoutOverlapping().everyFiveMinutes()

  new Schedule(async () => {
    await sweepExpiredRows()
  }).withName('projectshq-maintenance-sweep').withoutOverlapping().hourly()

  new Schedule(async () => {
    try {
      await db.unsafe('PRAGMA wal_checkpoint(TRUNCATE)')
    }
    catch {}
  }).withName('sqlite-wal-checkpoint').withoutOverlapping().daily()
}

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    drainWorkspaceStreams()
    void Promise.allSettled([drainWorkspaceWebhooks(3000), schedule.gracefulShutdown()]).then(() => process.exit(0))
  })
}
