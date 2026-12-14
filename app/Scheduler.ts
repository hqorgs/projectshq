import process from 'node:process'
import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import { Schedule, schedule } from '@stacksjs/scheduler'
import { syncAllEnabledRepos } from './Services/GitHub/sync'

/**
 * **Scheduler**
 *
 * Automatically pulls GitHub Issue updates across all connected repositories
 * every five minutes when auto-sync is enabled.
 */
export default function (): void {
  new Schedule(async () => {
    const connections = ((await db.unsafe(
      'SELECT id, account_login FROM github_connections WHERE auto_sync_enabled = 1',
    )) as unknown as Array<{ id: number, account_login: string }>) ?? []

    for (const conn of connections) {
      try {
        await syncAllEnabledRepos(conn.id)
      }
      catch (err) {
        log.error(`[ProjectsHQ] GitHub auto-sync failed for @${conn.account_login}:`, err)
      }
    }
  }).withName('github-auto-sync').withoutOverlapping().everyFiveMinutes()
}

process.on('SIGINT', () => {
  schedule.gracefulShutdown().then(() => process.exit(0))
})
