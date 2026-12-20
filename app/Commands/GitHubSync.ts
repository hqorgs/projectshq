// Native Buddy command: `./buddy github:sync [--workspace <slug>] [--force]`
import process from 'node:process'
import { defineCommand } from '@stacksjs/cli'
import { db } from '@stacksjs/database'
import { ExitCode } from '@stacksjs/types'
import { syncAllEnabledRepos } from '../Services/GitHub/sync'

export default defineCommand((cli) => {
  cli
    .command('github:sync', 'Run an immediate two-way GitHub Issues sync across connected workspaces')
    .option('--workspace <slug>', 'Only sync a specific workspace slug')
    .option('--force', 'Bypass ETag caches and perform a full sync', { default: false })
    .option('--json', 'Output machine-readable JSON', { default: false })
    .action(async (options: { workspace?: string, force?: boolean, json?: boolean }) => {
      try {
        const slug = String(options.workspace || '').trim()
        const conns = ((await db.unsafe(
          slug
            ? `SELECT c.id, c.workspace_id, w.slug FROM github_connections c JOIN workspaces w ON w.id = c.workspace_id WHERE w.slug = ?`
            : `SELECT c.id, c.workspace_id, w.slug FROM github_connections c JOIN workspaces w ON w.id = c.workspace_id`,
          slug ? [slug] : [],
        )) as unknown as Array<{ id: number, workspace_id: number, slug: string }>) ?? []
        const summaries = []
        for (const conn of conns) {
          const summary = await syncAllEnabledRepos(conn.id, { forceFull: Boolean(options.force) })
          summaries.push({ workspace: conn.slug, connectionId: conn.id, ...summary })
        }
        if (options.json)
          console.log(JSON.stringify({ ok: true, synced: summaries.length, summaries }))
        else
          console.log(`Synced ${summaries.length} GitHub connection(s).`)
        process.exit(ExitCode.Success)
      }
      catch (error) {
        console.error(`Error: ${error instanceof Error ? error.message : String(error)}`)
        process.exit(ExitCode.FatalError)
      }
    })

  return cli
})
