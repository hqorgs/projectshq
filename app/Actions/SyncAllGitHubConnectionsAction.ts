import { Action } from '@stacksjs/actions'
import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import { syncAllEnabledRepos } from '../Services/GitHub/sync'

export default new Action({
  name: 'SyncAllGitHubConnectionsAction',
  description: 'Periodically syncs all GitHub repositories for connections with auto-sync enabled.',
  method: 'POST',

  async handle() {
    const connections = ((await db.unsafe(
      'SELECT id, account_login FROM github_connections WHERE auto_sync_enabled = 1',
    )) as unknown as Array<{ id: number, account_login: string }>) ?? []

    let syncedConnections = 0
    for (const conn of connections) {
      try {
        await syncAllEnabledRepos(conn.id)
        syncedConnections++
      }
      catch (err) {
        log.error(`[ProjectsHQ] GitHub auto-sync failed for @${conn.account_login}:`, err)
      }
    }

    return { ok: true, syncedConnections }
  },
})
