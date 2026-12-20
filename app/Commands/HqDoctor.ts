// Native Buddy command: `./buddy hq:doctor [--json] [--fix-fts] [--backup <path>]`
import { existsSync, unlinkSync } from 'node:fs'
import { resolve } from 'node:path'
import process from 'node:process'
import { defineCommand } from '@stacksjs/cli'
import { db } from '@stacksjs/database'
import { ExitCode } from '@stacksjs/types'
import { decryptSecret } from '../Support/crypto'

export default defineCommand((cli) => {
  cli
    .command('hq:doctor', 'Check ProjectsHQ database health, FTS5 search index, APP_KEY encryption, integrity, and GitHub sync status')
    .option('--json', 'Output machine-readable JSON', { default: false })
    .option('--fix-fts', 'Rebuild the SQLite FTS5 index if row counts diverge', { default: false })
    .option('--backup <path>', 'Create an online SQLite backup via VACUUM INTO <path>')
    .action(async (options: { json?: boolean, fixFts?: boolean, backup?: string }) => {
      const checks: Array<{ name: string, ok: boolean, detail: string }> = []
      try {
        await db.unsafe('SELECT 1 AS ok')
        checks.push({ name: 'sqlite', ok: true, detail: 'Connected' })
      }
      catch (err) {
        checks.push({ name: 'sqlite', ok: false, detail: err instanceof Error ? err.message : 'Connection failed' })
      }

      try {
        const integrity = (await db.unsafe('PRAGMA integrity_check')) as unknown as Array<{ integrity_check?: string }>
        const firstVal = String(integrity?.[0]?.integrity_check || '')
        const ok = firstVal.toLowerCase() === 'ok'
        checks.push({ name: 'sqlite_integrity', ok, detail: ok ? 'ok' : firstVal || 'integrity_check failed' })
      }
      catch (err) {
        checks.push({ name: 'sqlite_integrity', ok: false, detail: err instanceof Error ? err.message : 'Check failed' })
      }

      try {
        const fkRows = (await db.unsafe('PRAGMA foreign_key_check')) as unknown as Array<Record<string, unknown>>
        const n = Array.isArray(fkRows) ? fkRows.length : 0
        checks.push({ name: 'sqlite_foreign_keys', ok: n === 0, detail: n === 0 ? 'No violations' : `${n} foreign key violation(s)` })
      }
      catch (err) {
        checks.push({ name: 'sqlite_foreign_keys', ok: false, detail: err instanceof Error ? err.message : 'Check failed' })
      }

      try {
        const modeRows = (await db.unsafe('PRAGMA journal_mode')) as unknown as Array<{ journal_mode?: string }>
        const mode = String(modeRows?.[0]?.journal_mode || 'unknown').toLowerCase()
        checks.push({ name: 'sqlite_wal', ok: mode === 'wal' || mode === 'memory', detail: `journal_mode=${mode}` })
      }
      catch {}

      try {
        if (options.fixFts)
          await db.unsafe(`INSERT INTO "cards_fts"("cards_fts") VALUES ('rebuild')`)
        const [ftsRows, cardRows] = await Promise.all([
          db.unsafe('SELECT COUNT(*) AS n FROM cards_fts') as unknown as Promise<Array<{ n: number }>>,
          db.unsafe('SELECT COUNT(*) AS n FROM cards') as unknown as Promise<Array<{ n: number }>>,
        ])
        const ftsCount = Number(ftsRows?.[0]?.n || 0)
        const cardCount = Number(cardRows?.[0]?.n || 0)
        const inSync = ftsCount === cardCount
        checks.push({
          name: 'cards_fts',
          ok: inSync,
          detail: inSync
            ? `${ftsCount} indexed cards (in sync)`
            : `${ftsCount} FTS rows vs ${cardCount} cards — run ./buddy hq:doctor --fix-fts`,
        })
      }
      catch {
        checks.push({ name: 'cards_fts', ok: false, detail: 'FTS5 index missing — run ./buddy migrate' })
      }

      const appKeyOk = Boolean((process.env.APP_KEY || '').trim())
      checks.push({ name: 'app_key', ok: appKeyOk, detail: appKeyOk ? 'Configured' : 'APP_KEY is not set' })

      try {
        const conns = ((await db.unsafe('SELECT id, account_login, access_token, last_sync_status FROM github_connections')) as unknown as Array<any>) ?? []
        const broken = conns.filter(c => !decryptSecret(c.access_token)).length
        const plaintext = conns.filter(c => typeof c.access_token === 'string' && c.access_token.length > 0 && !c.access_token.startsWith('enc:v1:')).length
        checks.push({
          name: 'github_connections',
          ok: broken === 0 && plaintext === 0,
          detail: broken > 0
            ? `${broken} of ${conns.length} connection(s) cannot be decrypted with current APP_KEY`
            : plaintext > 0
              ? `${plaintext} connection(s) store plaintext access tokens`
              : `${conns.length} connection(s) healthy`,
        })
      }
      catch (err) {
        checks.push({ name: 'github_connections', ok: false, detail: err instanceof Error ? err.message : 'Query failed' })
      }

      try {
        const hooks = ((await db.unsafe('SELECT id, secret_encrypted FROM workspace_webhooks')) as unknown as Array<{ id: number, secret_encrypted: string }>) ?? []
        const plaintextHooks = hooks.filter(h => typeof h.secret_encrypted === 'string' && h.secret_encrypted.length > 0 && !h.secret_encrypted.startsWith('enc:v1:')).length
        checks.push({
          name: 'workspace_webhooks_encryption',
          ok: plaintextHooks === 0,
          detail: plaintextHooks === 0 ? `${hooks.length} webhook secret(s) encrypted` : `${plaintextHooks} webhook secret(s) stored in plaintext`,
        })
      }
      catch {}

      try {
        const stale = (await db.unsafe("SELECT COUNT(*) AS n FROM cards WHERE github_sync_status IN ('pending_push', 'error') AND is_archived = 0")) as unknown as Array<{ n: number }>
        const n = Number(stale?.[0]?.n || 0)
        checks.push({ name: 'pending_pushes', ok: n === 0, detail: n === 0 ? 'None' : `${n} card(s) pending or errored on GitHub sync` })
      }
      catch {}

      if (options.backup) {
        const backupPath = resolve(String(options.backup))
        try {
          if (existsSync(backupPath))
            unlinkSync(backupPath)
          const escaped = backupPath.replace(/'/g, "''")
          await db.unsafe(`VACUUM INTO '${escaped}'`)
          checks.push({ name: 'sqlite_backup', ok: true, detail: `Saved to ${backupPath}` })
        }
        catch (err) {
          checks.push({ name: 'sqlite_backup', ok: false, detail: err instanceof Error ? err.message : 'Backup failed' })
        }
      }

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
