// Native Buddy command: `./buddy hq:doctor [--json]`
import process from 'node:process'
import { defineCommand } from '@stacksjs/cli'
import { db } from '@stacksjs/database'
import { ExitCode } from '@stacksjs/types'
import { decryptSecret } from '../Support/crypto'

export default defineCommand((cli) => {
  cli
    .command('hq:doctor', 'Check ProjectsHQ database health, FTS5 search index, APP_KEY encryption, and GitHub sync status')
    .option('--json', 'Output machine-readable JSON', { default: false })
    .action(async (options: { json?: boolean }) => {
      const checks: Array<{ name: string, ok: boolean, detail: string }> = []
      try {
        await db.unsafe('SELECT 1 AS ok')
        checks.push({ name: 'sqlite', ok: true, detail: 'Connected' })
      }
      catch (err) {
        checks.push({ name: 'sqlite', ok: false, detail: err instanceof Error ? err.message : 'Connection failed' })
      }

      try {
        const fts = (await db.unsafe("SELECT COUNT(*) AS n FROM cards_fts")) as unknown as Array<{ n: number }>
        checks.push({ name: 'cards_fts', ok: true, detail: `${Number(fts?.[0]?.n || 0)} indexed cards` })
      }
      catch {
        checks.push({ name: 'cards_fts', ok: false, detail: 'FTS5 index missing — run ./buddy migrate' })
      }

      const appKeyOk = Boolean((process.env.APP_KEY || '').trim())
      checks.push({ name: 'app_key', ok: appKeyOk, detail: appKeyOk ? 'Configured' : 'APP_KEY is not set' })

      try {
        const conns = ((await db.unsafe('SELECT id, account_login, access_token, last_sync_status FROM github_connections')) as unknown as Array<any>) ?? []
        const broken = conns.filter(c => !decryptSecret(c.access_token)).length
        checks.push({
          name: 'github_connections',
          ok: broken === 0,
          detail: broken > 0 ? `${broken} of ${conns.length} connection(s) cannot be decrypted with current APP_KEY` : `${conns.length} connection(s) healthy`,
        })
      }
      catch (err) {
        checks.push({ name: 'github_connections', ok: false, detail: err instanceof Error ? err.message : 'Query failed' })
      }

      try {
        const stale = (await db.unsafe("SELECT COUNT(*) AS n FROM cards WHERE github_sync_status IN ('pending_push', 'error') AND is_archived = 0")) as unknown as Array<{ n: number }>
        const n = Number(stale?.[0]?.n || 0)
        checks.push({ name: 'pending_pushes', ok: n === 0, detail: n === 0 ? 'None' : `${n} card(s) pending or errored on GitHub sync` })
      }
      catch {}

      const ok = checks.every(c => c.ok)
      if (options.json) {
        console.log(JSON.stringify({ ok, checks }))
      }
      else {
        for (const c of checks)
          console.log(`${c.ok ? '✓' : '✗'} ${c.name}: ${c.detail}`)
      }
      process.exit(ok ? ExitCode.Success : ExitCode.FatalError)
    })

  return cli
})
