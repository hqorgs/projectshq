import { Database } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const ROOT = join(import.meta.dir, '../..')

async function runBuddy(args: string[], env: Record<string, string>, timeoutMs = 25_000) {
  const proc = Bun.spawn(['bun', 'node_modules/@stacksjs/buddy/dist/cli.js', ...args], {
    cwd: ROOT,
    env: { ...process.env, ...env },
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const timer = setTimeout(() => {
    try { proc.kill('SIGKILL') } catch {}
  }, timeoutMs)
  try {
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(proc.stdout).text(),
      new Response(proc.stderr).text(),
      proc.exited,
    ])
    return { stdout, stderr, exitCode }
  }
  finally {
    clearTimeout(timer)
    try { proc.kill('SIGKILL') } catch {}
  }
}

describe('Layer 3: Real Buddy CLI E2E (hq:doctor & auth tokens)', () => {
  let tmpDir = ''
  let dbPath = ''
  let env: Record<string, string> = {}

  beforeAll(async () => {
    tmpDir = mkdtempSync(join(tmpdir(), 'projectshq-cli-e2e-'))
    dbPath = join(tmpDir, 'cli-e2e.sqlite')
    env = {
      APP_ENV: 'testing',
      NODE_ENV: 'test',
      APP_KEY: 'base64:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
      DB_CONNECTION: 'sqlite',
      DB_DATABASE: dbPath,
      DB_DATABASE_PATH: dbPath,
    }
    const migrated = await runBuddy(['migrate', '--no-generate'], env, 30_000)
    expect(migrated.exitCode, migrated.stderr || migrated.stdout).toBe(0)
    const sqlite = new Database(dbPath)
    sqlite.run('PRAGMA journal_mode = WAL')
    const now = new Date().toISOString()
    sqlite.run('INSERT INTO users (name, email, password, created_at, updated_at) VALUES (?, ?, ?, ?, ?)', ['CLI User', 'cli@rc.test', 'hash', now, now])
    sqlite.close()
  }, 40_000)

  afterAll(() => {
    if (tmpDir && existsSync(tmpDir))
      rmSync(tmpDir, { recursive: true, force: true })
  })

  it('runs hq:doctor --json --fix-fts --backup and reports healthy SQLite, FTS5, WAL, and backup file', async () => {
    const backupFile = join(tmpDir, 'backup.sqlite')
    const res = await runBuddy(['hq:doctor', '--json', '--fix-fts', '--backup', backupFile], env)
    expect(res.exitCode, res.stderr || res.stdout).toBe(0)
    const jsonLine = res.stdout.trim().split('\n').reverse().find(l => l.trim().startsWith('{')) || ''
    const report = JSON.parse(jsonLine)
    expect(report.ok).toBe(true)
    const names = report.checks.map((c: any) => c.name)
    expect(names).toContain('sqlite_integrity')
    expect(names).toContain('sqlite_foreign_keys')
    expect(names).toContain('cards_fts')
    expect(names).toContain('sqlite_backup')
    expect(existsSync(backupFile)).toBe(true)
  }, 30_000)

  it('mints, lists, and revokes a personal access token end-to-end via CLI', async () => {
    const mintedRes = await runBuddy(['auth:mint-token', '--email', 'cli@rc.test', '--name', 'e2e-cli', '--json'], env)
    expect(mintedRes.exitCode, mintedRes.stderr || mintedRes.stdout).toBe(0)
    const mintedLine = mintedRes.stdout.trim().split('\n').reverse().find(l => l.trim().startsWith('{')) || ''
    const minted = JSON.parse(mintedLine)
    expect(minted.access_token).toBeTruthy()
    expect(minted.token_id).toBeGreaterThan(0)

    const listRes = await runBuddy(['auth:list-tokens', '--email', 'cli@rc.test', '--json'], env)
    expect(listRes.exitCode, listRes.stderr || listRes.stdout).toBe(0)
    const listLine = listRes.stdout.trim().split('\n').reverse().find(l => l.trim().startsWith('{')) || ''
    const listed = JSON.parse(listLine)
    expect(listed.tokens.some((t: any) => Number(t.id) === Number(minted.token_id))).toBe(true)

    const revokeRes = await runBuddy(['auth:revoke-token', '--id', String(minted.token_id)], env)
    expect(revokeRes.exitCode, revokeRes.stderr || revokeRes.stdout).toBe(0)

    const listAfter = await runBuddy(['auth:list-tokens', '--email', 'cli@rc.test', '--json'], env)
    const afterLine = listAfter.stdout.trim().split('\n').reverse().find(l => l.trim().startsWith('{')) || ''
    const after = JSON.parse(afterLine)
    expect(after.tokens.some((t: any) => Number(t.id) === Number(minted.token_id))).toBe(false)
  }, 45_000)
})
