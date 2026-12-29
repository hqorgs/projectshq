#!/usr/bin/env bun
/**
 * Idempotent bootstrap for the Stacks Team workspace in ProjectsHQ:
 *   1. Ensures Chris (chris@stacksjs.com) and Glenn (glenn@stacksjs.com) accounts exist.
 *   2. Creates/updates the Stacks built-in Team ("Stacks") with Chris (owner) and Glenn (admin).
 *   3. Links the shared Stacks Workspace to that Team.
 *   4. Connects GitHub across hqorgs, stacksjs, home-lang, zig-utils, craft-native, pantry-pm, pickier, den-shell.
 *   5. Creates organized boards for every HQ app, flagship Stacks/Home/Zig projects, and ecosystem rollups,
 *      enables sync on every active repository, and pulls open GitHub issues.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import process from 'node:process'
import { db } from '@stacksjs/database'
import { connectGitHubAccount, syncSingleRepo } from '../app/Services/GitHub/sync'
import { createDefaultColumns, deriveKeyPrefix, recordActivity, slugify } from '../app/Support/access'

const WATCHED_ORGS = [
  'hqorgs',
  'stacksjs',
  'home-lang',
  'zig-utils',
  'craft-native',
  'pantry-pm',
  'pickier',
  'den-shell',
]

const DEDICATED_REPO_BOARDS: Record<string, { name: string, slug?: string, keyPrefix: string, color: string }> = {
  // All HQ Apps
  'hqorgs/projectshq': { name: 'ProjectsHQ', keyPrefix: 'PHQ', color: '#2563eb' },
  'hqorgs/bughq': { name: 'BugHQ', keyPrefix: 'BUG', color: '#e11d48' },
  'hqorgs/analyticshq': { name: 'AnalyticsHQ', keyPrefix: 'ANA', color: '#0ea5e9' },
  'hqorgs/statushq': { name: 'StatusHQ', keyPrefix: 'STS', color: '#10b981' },
  'hqorgs/commshq': { name: 'CommsHQ', keyPrefix: 'CMS', color: '#8b5cf6' },
  'hqorgs/loghq': { name: 'LogHQ', keyPrefix: 'LOG', color: '#f59e0b' },
  'hqorgs/hq.support': { name: 'HQ Support', keyPrefix: 'SUP', color: '#06b6d4' },
  'hqorgs/mapshq': { name: 'MapsHQ', keyPrefix: 'MAP', color: '#14b8a6' },
  'hqorgs/hqorgs.com': { name: 'HQOrgs.com', keyPrefix: 'HQO', color: '#3b82f6' },
  // Flagship Stacks / Home / Zig / Tooling projects
  'stacksjs/stacks': { name: 'Stacks Framework', keyPrefix: 'STK', color: '#2563eb' },
  'stacksjs/dtsx': { name: 'dtsx', keyPrefix: 'DTSX', color: '#6366f1' },
  'home-lang/home': { name: 'Home Language', keyPrefix: 'HOME', color: '#7c3aed' },
  'home-lang/home-os': { name: 'HomeOS', slug: 'home-os', keyPrefix: 'HOS', color: '#9333ea' },
  'zig-utils/zig-js': { name: 'zig-js', keyPrefix: 'ZJS', color: '#ea580c' },
  'zig-utils/zig-routing': { name: 'zig-routing', keyPrefix: 'ZRT', color: '#d97706' },
  'craft-native/craft': { name: 'Craft Native', keyPrefix: 'CRF', color: '#0284c7' },
  'pantry-pm/pantry': { name: 'Pantry', keyPrefix: 'PNT', color: '#0d9488' },
  'pickier/pickier': { name: 'Pickier', keyPrefix: 'PKR', color: '#059669' },
  'den-shell/den': { name: 'Den Shell', keyPrefix: 'DEN', color: '#475569' },
}

const ORG_ROLLUP_BOARDS: Record<string, { name: string, slug?: string, keyPrefix: string, color: string, description: string }> = {
  hqorgs: {
    name: 'HQ SDKs & Integrations',
    keyPrefix: 'HQSD',
    color: '#3b82f6',
    description: 'Tracked HQ SDK and framework integration repositories across hqorgs.',
  },
  stacksjs: {
    name: 'Stacks.js Packages',
    slug: 'stacksjs-packages',
    keyPrefix: 'STKP',
    color: '#4f46e5',
    description: 'All StacksJS organization libraries, plugins, and tooling repositories.',
  },
  'home-lang': {
    name: 'Home Ecosystem',
    keyPrefix: 'HMEC',
    color: '#7c3aed',
    description: 'Home Language applications, demos, and ecosystem repositories.',
  },
  'zig-utils': {
    name: 'zig-utils',
    keyPrefix: 'ZIGU',
    color: '#ea580c',
    description: 'All zig-utils packages, parsers, networking, security, and runtime libraries.',
  },
  'pantry-pm': {
    name: 'Pantry',
    keyPrefix: 'PNT',
    color: '#0d9488',
    description: 'Pantry package manager and ops repositories.',
  },
}

async function ensureUser(name: string, email: string): Promise<{ id: number, name: string, email: string, created: boolean }> {
  const normalized = email.trim().toLowerCase()
  const rows = ((await db.unsafe('SELECT id, name, email FROM users WHERE lower(email) = ? LIMIT 1', [normalized])) as unknown as Array<{ id: number, name: string, email: string }>) ?? []
  if (rows[0])
    return { ...rows[0], created: false }

  const now = new Date().toISOString()
  const randomSecret = randomBytes(24).toString('base64url')
  const hashed = await Bun.password.hash(randomSecret, { algorithm: 'argon2id' })
  await db.unsafe(
    'INSERT INTO users (name, email, password, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    [name, normalized, hashed, now, now],
  )
  const inserted = ((await db.unsafe('SELECT id, name, email FROM users WHERE lower(email) = ? LIMIT 1', [normalized])) as unknown as Array<{ id: number, name: string, email: string }>)[0]
  if (!inserted)
    throw new Error(`Failed to create user ${normalized}`)
  return { ...inserted, created: true }
}

async function ensureBoard(workspaceId: number, spec: {
  name: string
  slug: string
  keyPrefix: string
  color: string
  description: string
  githubRepoFullName?: string | null
  position: number
}): Promise<{ id: number, name: string }> {
  const existing = ((await db.unsafe(
    'SELECT id, name FROM boards WHERE workspace_id = ? AND slug = ? LIMIT 1',
    [workspaceId, spec.slug],
  )) as unknown as Array<{ id: number, name: string }>) ?? []
  if (existing[0]) {
    const cols = ((await db.unsafe('SELECT id FROM board_columns WHERE board_id = ? LIMIT 1', [existing[0].id])) as unknown as any[]) ?? []
    if (cols.length === 0)
      await createDefaultColumns(existing[0].id)
    return existing[0]
  }

  const now = new Date().toISOString()
  await db.unsafe(
    `INSERT INTO boards (workspace_id, name, slug, key_prefix, description, icon, color, default_view, github_repo_full_name, next_card_number, is_archived, position, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 'i-hugeicons-kanban', ?, 'board', ?, 1, 0, ?, ?, ?)`,
    [workspaceId, spec.name, spec.slug, spec.keyPrefix || deriveKeyPrefix(spec.name), spec.description, spec.color, spec.githubRepoFullName ?? null, spec.position, now, now],
  )
  const created = ((await db.unsafe(
    'SELECT id, name FROM boards WHERE workspace_id = ? AND slug = ? LIMIT 1',
    [workspaceId, spec.slug],
  )) as unknown as Array<{ id: number, name: string }>)[0]
  if (!created)
    throw new Error(`Failed to create board ${spec.name}`)
  await createDefaultColumns(created.id)
  return created
}

async function main(): Promise<void> {
  const githubToken = (process.env.GITHUB_TOKEN || '').trim()
  if (!githubToken)
    throw new Error('GITHUB_TOKEN env var is required to discover and sync GitHub repositories.')

  const now = new Date().toISOString()

  // 1. Ensure Chris and Glenn users
  const chris = await ensureUser('Chris Breuer', 'chris@stacksjs.com')
  const glenn = await ensureUser('Glenn Michael Torregosa', 'glenn@stacksjs.com')
  console.log('[team] Users ready:', chris.email, '(id=' + chris.id + ', created=' + chris.created + '),', glenn.email, '(id=' + glenn.id + ', created=' + glenn.created + ')')

  // 2. Ensure Stacks built-in Team ("Stacks")
  let team = ((await db.unsafe('SELECT * FROM teams WHERE name = ? ORDER BY id ASC LIMIT 1', ['Stacks'])) as unknown as Array<any>)[0]
  if (!team) {
    await db.unsafe(
      `INSERT INTO teams (uuid, name, description, member_count, status, created_at, updated_at)
       VALUES (?, 'Stacks', 'Stacks, HQ Apps, Home Language, and Zig Utils core engineering team.', 2, 'active', ?, ?)`,
      [randomUUID(), now, now],
    )
    team = ((await db.unsafe('SELECT * FROM teams WHERE name = ? ORDER BY id ASC LIMIT 1', ['Stacks'])) as unknown as Array<any>)[0]
  }
  const teamId = Number(team.id)

  for (const m of [
    { userId: chris.id, role: 'owner' },
    { userId: glenn.id, role: 'admin' },
  ]) {
    const existingMember = ((await db.unsafe(
      'SELECT id FROM team_members WHERE team_id = ? AND user_id = ? LIMIT 1',
      [teamId, m.userId],
    )) as unknown as Array<{ id: number }>)[0]
    if (!existingMember) {
      await db.unsafe(
        `INSERT INTO team_members (uuid, team_id, user_id, role, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'active', ?, ?)`,
        [randomUUID(), teamId, m.userId, m.role, now, now],
      )
    }
    else {
      await db.unsafe(
        'UPDATE team_members SET role = ?, status = \'active\', updated_at = ? WHERE id = ?',
        [m.role, now, existingMember.id],
      )
    }
  }

  const memberCountRow = ((await db.unsafe('SELECT COUNT(*) AS n FROM team_members WHERE team_id = ? AND status = \'active\'', [teamId])) as unknown as Array<{ n: number }>)[0]
  await db.unsafe('UPDATE teams SET member_count = ?, updated_at = ? WHERE id = ?', [Number(memberCountRow?.n || 2), now, teamId])

  // Record accepted team invitation for Glenn for audit trail consistency
  const existingInv = ((await db.unsafe(
    'SELECT id FROM team_invitations WHERE team_id = ? AND lower(email) = ? LIMIT 1',
    [teamId, glenn.email],
  )) as unknown as Array<{ id: number }>)[0]
  if (!existingInv) {
    const tokenHash = createHash('sha256').update(randomBytes(32)).digest('hex')
    await db.unsafe(
      `INSERT INTO team_invitations (uuid, team_id, email, role, token_hash, pending_key, invited_by_user_id, accepted_by_user_id, status, delivery_status, expires_at, accepted_at, created_at, updated_at)
       VALUES (?, ?, ?, 'admin', ?, NULL, ?, ?, 'accepted', 'delivered', ?, ?, ?, ?)`,
      [randomUUID(), teamId, glenn.email, tokenHash, chris.id, glenn.id, now, now, now, now],
    )
  }
  console.log('[team] Stacks Team ready (id=' + teamId + ', members=' + Number(memberCountRow?.n || 2) + ')')

  // 3. Ensure shared Stacks Team Workspace
  let ws = ((await db.unsafe('SELECT * FROM workspaces WHERE team_id = ? ORDER BY id ASC LIMIT 1', [teamId])) as unknown as Array<any>)[0]
  if (!ws) {
    await db.unsafe(
      `INSERT INTO workspaces (name, slug, description, accent_color, owner_id, team_id, default_github_orgs_json, created_at, updated_at)
       VALUES ('Stacks', 'stacks', 'Shared Stacks Team workspace tracking all HQ apps, StacksJS packages, Home Language, and Zig Utils.', '#2563eb', ?, ?, ?, ?, ?)`,
      [chris.id, teamId, JSON.stringify(WATCHED_ORGS), now, now],
    )
    ws = ((await db.unsafe('SELECT * FROM workspaces WHERE team_id = ? ORDER BY id ASC LIMIT 1', [teamId])) as unknown as Array<any>)[0]
  }
  else {
    await db.unsafe(
      'UPDATE workspaces SET name = \'Stacks\', default_github_orgs_json = ?, updated_at = ? WHERE id = ?',
      [JSON.stringify(WATCHED_ORGS), now, ws.id],
    )
  }
  const workspaceId = Number(ws.id)
  console.log('[team] Workspace ready: Stacks (id=' + workspaceId + ', team_id=' + teamId + ')')

  // 4. Connect GitHub account & discover ALL repos across watched orgs
  console.log('[github] Connecting GitHub and discovering repos across:', WATCHED_ORGS.join(', '))
  const { connection, repos } = await connectGitHubAccount({
    workspaceId,
    userId: chris.id,
    actorName: chris.name,
    accessToken: githubToken,
    watchedOrgs: WATCHED_ORGS,
    autoSyncEnabled: true,
    autoPushEnabled: true,
    syncPrs: false,
  })
  console.log('[github] Connected @' + connection.account_login + ', discovered ' + repos.length + ' repositories.')

  // 5. Create organized boards & map every active repo with sync_enabled = 1
  let pos = 0
  const boardIdByKey = new Map<string, number>()

  for (const [repoFull, spec] of Object.entries(DEDICATED_REPO_BOARDS)) {
    const b = await ensureBoard(workspaceId, {
      name: spec.name,
      slug: spec.slug ?? slugify(spec.name),
      keyPrefix: spec.keyPrefix,
      color: spec.color,
      description: `Tracked board synced with ${repoFull}.`,
      githubRepoFullName: repoFull,
      position: pos++,
    })
    boardIdByKey.set(repoFull.toLowerCase(), b.id)
  }

  for (const [org, spec] of Object.entries(ORG_ROLLUP_BOARDS)) {
    const b = await ensureBoard(workspaceId, {
      name: spec.name,
      slug: spec.slug ?? slugify(spec.name),
      keyPrefix: spec.keyPrefix,
      color: spec.color,
      description: spec.description,
      githubRepoFullName: null,
      position: pos++,
    })
    boardIdByKey.set(`org:${org.toLowerCase()}`, b.id)
  }

  const activeRepos = repos.filter(r => !r.is_archived && r.name !== '.github')
  let mappedCount = 0
  for (const repo of activeRepos) {
    const fullLower = repo.full_name.toLowerCase()
    const orgLower = repo.owner.toLowerCase()
    const targetBoardId = boardIdByKey.get(fullLower) ?? boardIdByKey.get(`org:${orgLower}`) ?? null
    const isDedicated = boardIdByKey.has(fullLower)
    await db.unsafe(
      'UPDATE github_repos SET sync_enabled = 1, auto_create_board = ?, board_id = ?, updated_at = ? WHERE id = ?',
      [isDedicated ? 1 : 0, targetBoardId, now, repo.id],
    )
    mappedCount += 1
  }
  console.log('[github] Enabled and mapped ' + mappedCount + ' active repositories across ' + pos + ' organized boards.')

  // 6. Sync issues for every enabled repo with open issues (bounded concurrency = 4)
  const toSync = activeRepos.filter(r => Number(r.open_issues_count || 0) > 0)
  console.log('[github] Syncing open issues across ' + toSync.length + ' repos with issues (concurrency=4)...')

  let syncedRepos = 0
  let totalCreated = 0
  let totalUpdated = 0
  let failures = 0
  const queue = [...toSync]

  const worker = async () => {
    while (queue.length > 0) {
      const repo = queue.shift()
      if (!repo)
        break
      try {
        const res = await syncSingleRepo(connection.id, repo.id, { forceFull: false })
        syncedRepos += 1
        totalCreated += res.created
        totalUpdated += res.updated
      }
      catch (err) {
        failures += 1
        console.warn('[github] Sync warning for ' + repo.full_name + ':', err instanceof Error ? err.message : String(err))
      }
    }
  }

  await Promise.all([worker(), worker(), worker(), worker()])

  const summary = `Synced ${syncedRepos} active repo(s) (${mappedCount} tracked across ${WATCHED_ORGS.length} orgs): ${totalCreated} created, ${totalUpdated} updated${failures ? `, ${failures} warning(s)` : ''}.`
  await db.unsafe(
    'UPDATE github_connections SET last_synced_at = ?, last_sync_status = ?, last_sync_summary = ?, updated_at = ? WHERE id = ?',
    [new Date().toISOString(), failures ? 'partial' : 'ok', summary, new Date().toISOString(), connection.id],
  )
  await recordActivity({
    workspaceId,
    actorName: chris.name,
    action: 'team.bootstrapped',
    summary,
  })

  const cardCountRow = ((await db.unsafe('SELECT COUNT(*) AS n FROM cards WHERE board_id IN (SELECT id FROM boards WHERE workspace_id = ?) AND is_archived = 0', [workspaceId])) as unknown as Array<{ n: number }>)[0]
  const boardCountRow = ((await db.unsafe('SELECT COUNT(*) AS n FROM boards WHERE workspace_id = ? AND is_archived = 0', [workspaceId])) as unknown as Array<{ n: number }>)[0]
  console.log('BOOTSTRAP_COMPLETE:', JSON.stringify({
    teamId,
    workspaceId,
    members: [chris.email, glenn.email],
    orgs: WATCHED_ORGS,
    trackedRepos: mappedCount,
    syncedReposWithIssues: syncedRepos,
    boards: Number(boardCountRow?.n || 0),
    cards: Number(cardCountRow?.n || 0),
    created: totalCreated,
    updated: totalUpdated,
    failures,
  }))
}

await main()
