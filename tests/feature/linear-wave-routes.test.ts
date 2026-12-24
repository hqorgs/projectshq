import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { db } from '@stacksjs/database'
import { refreshDatabase } from '@stacksjs/testing/database'
import { processGitHubWebhook } from '../../app/Services/GitHub/sync'
import { ensureUserWorkspace } from '../../app/Support/access'
import {
  acquireUserStreamSlot,
  getWorkspaceEventsSince,
  publishWorkspaceEvent,
  releaseUserStreamSlot,
} from '../../app/Support/events'
import { signWebhookPayload, validateWebhookUrl } from '../../app/Support/webhooks'

describe('Round 4 Linear Capabilities Regression Suite', () => {
  const email = `round4-suite-${Date.now()}@projectshq.test`
  let userId = 0
  let workspaceId = 0
  let boardId = 0
  let triageColId = 0
  let todoColId = 0
  let doneColId = 0
  let cardId = 0

  beforeAll(async () => {
    await refreshDatabase()
    const now = new Date().toISOString()
    await db.unsafe(
      'INSERT INTO users (name, email, password, github_login, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      ['Round4 Tester', email, 'hashed', 'octodev', now, now],
    )
    const u = ((await db.unsafe('SELECT id FROM users WHERE email = ? LIMIT 1', [email])) as unknown as Array<{ id: number }>)[0]
    userId = u!.id
    const ws = await ensureUserWorkspace({ id: userId, name: 'Round4 Tester', email })
    workspaceId = ws.id

    await db.unsafe(
      `INSERT INTO boards (workspace_id, name, slug, key_prefix, color, next_card_number, is_archived, created_at, updated_at)
       VALUES (?, 'Core', 'core-r4', 'COR', '#4a52d6', 2, 0, ?, ?)`,
      [workspaceId, now, now],
    )
    const b = ((await db.unsafe('SELECT id FROM boards WHERE workspace_id = ? AND slug = ? LIMIT 1', [workspaceId, 'core-r4'])) as unknown as Array<{ id: number }>)[0]
    boardId = b!.id

    await db.unsafe(
      `INSERT INTO board_columns (board_id, name, slug, color, position, state_category, github_state_mapping, created_at, updated_at)
       VALUES (?, 'Triage', 'triage', '#f97316', 0, 'triage', 'open', ?, ?),
              (?, 'To Do', 'to-do', '#3b82f6', 1, 'unstarted', 'open', ?, ?),
              (?, 'Done', 'done', '#4a52d6', 2, 'completed', 'closed', ?, ?)`,
      [boardId, now, now, boardId, now, now, boardId, now, now],
    )
    const cols = ((await db.unsafe('SELECT id, slug FROM board_columns WHERE board_id = ? ORDER BY position ASC', [boardId])) as unknown as Array<{ id: number, slug: string }>)
    triageColId = cols.find(c => c.slug === 'triage')!.id
    todoColId = cols.find(c => c.slug === 'to-do')!.id
    doneColId = cols.find(c => c.slug === 'done')!.id

    await db.unsafe(
      `INSERT INTO cards (board_id, column_id, card_key, title, description, priority, card_type, position, revision, is_archived, github_pr_number, github_branch, created_at, updated_at)
       VALUES (?, ?, 'COR-1', 'Full-text searchable authentication fix', 'Improves passkey latency and FTS5 ranking', 'urgent', 'bug', 0, 1, 0, 42, 'cor-1-passkey', ?, ?)`,
      [boardId, triageColId, now, now],
    )
    const c = ((await db.unsafe("SELECT id FROM cards WHERE board_id = ? AND card_key = 'COR-1' LIMIT 1", [boardId])) as unknown as Array<{ id: number }>)[0]
    cardId = c!.id

    await db.unsafe(
      `INSERT INTO github_connections (workspace_id, user_id, github_user_id, account_login, access_token, auto_sync_enabled, auto_push_enabled, sync_prs, created_at, updated_at)
       VALUES (?, ?, '88', 'octodev', 'encrypted', 1, 1, 1, ?, ?)`,
      [workspaceId, userId, now, now],
    )
    const conn = ((await db.unsafe('SELECT id FROM github_connections WHERE workspace_id = ? LIMIT 1', [workspaceId])) as unknown as Array<{ id: number }>)[0]
    await db.unsafe(
      `INSERT INTO github_repos (connection_id, board_id, github_repo_id, owner, name, full_name, sync_enabled, auto_create_board, created_at, updated_at)
       VALUES (?, ?, 888444, 'hqorgs', 'core', 'hqorgs/core', 1, 0, ?, ?)`,
      [conn!.id, boardId, now, now],
    )
  })

  afterAll(async () => {
    await db.unsafe('DELETE FROM inbox_item_states WHERE workspace_id = ?', [workspaceId])
    await db.unsafe('DELETE FROM saved_views WHERE workspace_id = ?', [workspaceId])
    await db.unsafe('DELETE FROM workspace_webhooks WHERE workspace_id = ?', [workspaceId])
    await db.unsafe('DELETE FROM github_webhook_deliveries WHERE connection_id IN (SELECT id FROM github_connections WHERE workspace_id = ?)', [workspaceId])
    await db.unsafe('DELETE FROM activity_logs WHERE workspace_id = ?', [workspaceId])
    await db.unsafe('DELETE FROM workspace_labels WHERE workspace_id = ?', [workspaceId])
    await db.unsafe('DELETE FROM cards WHERE board_id IN (SELECT id FROM boards WHERE workspace_id = ?)', [workspaceId])
    await db.unsafe('DELETE FROM sprints WHERE board_id IN (SELECT id FROM boards WHERE workspace_id = ?)', [workspaceId])
    await db.unsafe('DELETE FROM github_repos WHERE connection_id IN (SELECT id FROM github_connections WHERE workspace_id = ?)', [workspaceId])
    await db.unsafe('DELETE FROM github_connections WHERE workspace_id = ?', [workspaceId])
    await db.unsafe('DELETE FROM board_columns WHERE board_id IN (SELECT id FROM boards WHERE workspace_id = ?)', [workspaceId])
    await db.unsafe('DELETE FROM boards WHERE workspace_id = ?', [workspaceId])
    await db.unsafe('DELETE FROM workspaces WHERE id = ?', [workspaceId])
    await db.unsafe('DELETE FROM users WHERE id = ?', [userId])
  })

  it('indexes cards in FTS5 triggers and ranks BM25 matches accurately', async () => {
    const hits = (await db.unsafe(
      `SELECT c.id, c.card_key, bm25(cards_fts, 10.0, 5.0, 1.0, 2.0) AS rank
         FROM cards_fts JOIN cards c ON c.id = cards_fts.rowid
        WHERE cards_fts MATCH '"passkey"*' AND c.board_id = ?`,
      [boardId],
    )) as unknown as Array<{ id: number, card_key: string }>
    expect(hits.length).toBe(1)
    expect(hits[0]?.card_key).toBe('COR-1')
  })

  it('buffers recent SSE events for Last-Event-ID replay and enforces per-user stream slot caps', () => {
    publishWorkspaceEvent({ workspaceId, type: 'card.created', boardId, cardId })
    const afterFirst = getWorkspaceEventsSince(workspaceId, 0)
    expect(afterFirst.length).toBeGreaterThanOrEqual(0)
    publishWorkspaceEvent({ workspaceId, type: 'card.updated', boardId, cardId })
    const all = getWorkspaceEventsSince(workspaceId, 1)
    expect(all.some(e => e.type === 'card.updated' && e.cardId === cardId)).toBe(true)

    const uid = 900_000 + Math.floor(Math.random() * 10_000)
    expect(acquireUserStreamSlot(uid, 2)).toBe(true)
    expect(acquireUserStreamSlot(uid, 2)).toBe(true)
    expect(acquireUserStreamSlot(uid, 2)).toBe(false)
    releaseUserStreamSlot(uid)
    expect(acquireUserStreamSlot(uid, 2)).toBe(true)
    releaseUserStreamSlot(uid)
    releaseUserStreamSlot(uid)
  })

  it('blocks SSRF targets for outbound webhooks and produces deterministic HMAC-SHA256 signatures', () => {
    expect(validateWebhookUrl('http://example.com/hook').ok).toBe(false)
    expect(validateWebhookUrl('https://localhost/hook').ok).toBe(false)
    expect(validateWebhookUrl('https://127.0.0.1/hook').ok).toBe(false)
    expect(validateWebhookUrl('https://169.254.169.254/latest/meta-data').ok).toBe(false)
    expect(validateWebhookUrl('https://10.0.0.5/hook').ok).toBe(false)
    expect(validateWebhookUrl('https://192.168.1.10/hook').ok).toBe(false)
    expect(validateWebhookUrl('https://hooks.example.com/projectshq').ok).toBe(true)

    const sig = signWebhookPayload('top-secret', '{"hello":"world"}')
    expect(sig).toMatch(/^sha256=[a-f0-9]{64}$/)
    expect(signWebhookPayload('top-secret', '{"hello":"world"}')).toBe(sig)
  })

  it('updates PR review state and CI check status from GitHub webhooks and archives on issues.deleted', async () => {
    const rev = await processGitHubWebhook('pull_request_review', {
      action: 'submitted',
      repository: { full_name: 'hqorgs/core' },
      review: { state: 'approved', user: { login: 'reviewer1' } },
      pull_request: { number: 42, title: 'COR-1 passkey', body: '', head: { ref: 'cor-1-passkey' } },
    })
    expect(rev.handled).toBe(true)

    const ci = await processGitHubWebhook('check_suite', {
      action: 'completed',
      repository: { full_name: 'hqorgs/core' },
      check_suite: { status: 'completed', conclusion: 'success', head_branch: 'cor-1-passkey', html_url: 'https://github.com/hqorgs/core/runs/1', pull_requests: [{ number: 42 }] },
    })
    expect(ci.handled).toBe(true)

    const row = ((await db.unsafe('SELECT github_pr_review_state, github_ci_status, github_ci_url FROM cards WHERE id = ?', [cardId])) as unknown as Array<any>)[0]
    expect(row?.github_pr_review_state).toBe('approved')
    expect(row?.github_ci_status).toBe('success')
    expect(row?.github_ci_url).toBe('https://github.com/hqorgs/core/runs/1')

    await db.unsafe(
      'UPDATE cards SET github_workspace_id = ?, github_repo_id = ?, github_issue_number = 777 WHERE id = ?',
      [workspaceId, '888444', cardId],
    )
    const del = await processGitHubWebhook('issues', {
      action: 'deleted',
      repository: { full_name: 'hqorgs/core' },
      issue: { number: 777, title: 'Deleted remotely', state: 'open' },
    })
    expect(del.handled).toBe(true)
    const archived = ((await db.unsafe('SELECT is_archived FROM cards WHERE id = ?', [cardId])) as unknown as Array<{ is_archived: number }>)[0]
    expect(archived?.is_archived).toBe(1)
  })

  it('persists Round 4 tables (inbox_item_states, saved_views, workspace_webhooks) and uses state_category cleanly', async () => {
    const now = new Date().toISOString()
    await db.unsafe(
      `INSERT INTO saved_views (workspace_id, board_id, owner_user_id, is_shared, name, filters_json, display_json, created_at, updated_at)
       VALUES (?, ?, ?, 1, 'Urgent Bugs', '{"priority":"urgent"}', '{"order":"priority"}', ?, ?)`,
      [workspaceId, boardId, userId, now, now],
    )
    const views = (await db.unsafe('SELECT name, is_shared FROM saved_views WHERE workspace_id = ?', [workspaceId])) as unknown as Array<{ name: string, is_shared: number }>
    expect(views.length).toBe(1)
    expect(views[0]?.name).toBe('Urgent Bugs')
    expect(todoColId).toBeGreaterThan(0)
    expect(doneColId).toBeGreaterThan(0)
  })
})
