import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { db } from '@stacksjs/database'
import { refreshDatabase } from '@stacksjs/testing/database'
import { processGitHubWebhook } from '../../app/Services/GitHub/sync'
import { ensureUserWorkspace } from '../../app/Support/access'
import { publishWorkspaceEvent, subscribeWorkspaceEvents } from '../../app/Support/events'

describe('Wave C Linear parity backend features', () => {
  const testEmail = `wave-c-${Date.now()}@projectshq.test`
  let userId = 0
  let workspaceId = 0
  let boardId = 0
  let todoColId = 0
  let reviewColId = 0
  let doneColId = 0
  let cardId = 0
  let cardKey = ''

  beforeAll(async () => {
    await refreshDatabase()
    const now = new Date().toISOString()
    await db.unsafe(
      'INSERT INTO users (name, email, password, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      ['Wave C Tester', testEmail, 'hashed-pw', now, now],
    )
    const u = ((await db.unsafe('SELECT id FROM users WHERE email = ? LIMIT 1', [testEmail])) as unknown as Array<{ id: number }>)[0]
    userId = u!.id
    const ws = await ensureUserWorkspace({ id: userId, name: 'Wave C Tester', email: testEmail })
    workspaceId = ws.id

    await db.unsafe(
      `INSERT INTO boards (workspace_id, name, slug, key_prefix, color, next_card_number, is_archived, created_at, updated_at)
       VALUES (?, 'Engineering', 'eng-wave-c', 'ENG', '#5e6ad2', 2, 0, ?, ?)`,
      [workspaceId, now, now],
    )
    const b = ((await db.unsafe('SELECT id FROM boards WHERE workspace_id = ? AND slug = ? LIMIT 1', [workspaceId, 'eng-wave-c'])) as unknown as Array<{ id: number }>)[0]
    boardId = b!.id

    await db.unsafe(
      `INSERT INTO board_columns (board_id, name, slug, color, position, github_state_mapping, created_at, updated_at)
       VALUES (?, 'To Do', 'to-do', '#3b82f6', 0, 'open', ?, ?),
              (?, 'In Review', 'in-review', '#10b981', 1, 'open', ?, ?),
              (?, 'Done', 'done', '#5e6ad2', 2, 'closed', ?, ?)`,
      [boardId, now, now, boardId, now, now, boardId, now, now],
    )
    const cols = ((await db.unsafe('SELECT id, slug FROM board_columns WHERE board_id = ? ORDER BY position ASC', [boardId])) as unknown as Array<{ id: number, slug: string }>)
    todoColId = cols.find(c => c.slug === 'to-do')!.id
    reviewColId = cols.find(c => c.slug === 'in-review')!.id
    doneColId = cols.find(c => c.slug === 'done')!.id

    cardKey = 'ENG-1'
    await db.unsafe(
      `INSERT INTO cards (board_id, column_id, card_key, title, priority, card_type, position, revision, is_archived, created_at, updated_at)
       VALUES (?, ?, ?, 'Auto-transition from PR webhook', 'high', 'feature', 0, 1, 0, ?, ?)`,
      [boardId, todoColId, cardKey, now, now],
    )
    const c = ((await db.unsafe('SELECT id FROM cards WHERE board_id = ? AND card_key = ? LIMIT 1', [boardId, cardKey])) as unknown as Array<{ id: number }>)[0]
    cardId = c!.id

    await db.unsafe(
      `INSERT INTO github_connections (workspace_id, user_id, github_user_id, account_login, access_token, auto_sync_enabled, auto_push_enabled, sync_prs, created_at, updated_at)
       VALUES (?, ?, '77', 'chrisbbreuer', 'encrypted', 1, 1, 1, ?, ?)`,
      [workspaceId, userId, now, now],
    )
    const conn = ((await db.unsafe('SELECT id FROM github_connections WHERE workspace_id = ? LIMIT 1', [workspaceId])) as unknown as Array<{ id: number }>)[0]
    await db.unsafe(
      `INSERT INTO github_repos (connection_id, board_id, github_repo_id, owner, name, full_name, sync_enabled, auto_create_board, created_at, updated_at)
       VALUES (?, ?, 999111, 'hqorgs', 'projectshq', 'hqorgs/projectshq', 1, 0, ?, ?)`,
      [conn!.id, boardId, now, now],
    )
  })

  afterAll(async () => {
    await db.unsafe('DELETE FROM activity_logs WHERE workspace_id = ?', [workspaceId])
    await db.unsafe('DELETE FROM cards WHERE board_id IN (SELECT id FROM boards WHERE workspace_id = ?)', [workspaceId])
    await db.unsafe('DELETE FROM github_repos WHERE connection_id IN (SELECT id FROM github_connections WHERE workspace_id = ?)', [workspaceId])
    await db.unsafe('DELETE FROM github_connections WHERE workspace_id = ?', [workspaceId])
    await db.unsafe('DELETE FROM board_columns WHERE board_id IN (SELECT id FROM boards WHERE workspace_id = ?)', [workspaceId])
    await db.unsafe('DELETE FROM sprints WHERE board_id IN (SELECT id FROM boards WHERE workspace_id = ?)', [workspaceId])
    await db.unsafe('DELETE FROM boards WHERE workspace_id = ?', [workspaceId])
    await db.unsafe('DELETE FROM workspaces WHERE id = ?', [workspaceId])
    await db.unsafe('DELETE FROM users WHERE id = ?', [userId])
  })

  it('delivers workspace SSE events only to subscribed workspace listeners and unsubscribes cleanly', () => {
    const received: Array<{ type: string, cardId?: number }> = []
    const unsub = subscribeWorkspaceEvents(workspaceId, (evt) => {
      received.push({ type: evt.type, cardId: evt.cardId })
    })
    publishWorkspaceEvent({ workspaceId, type: 'card.moved', boardId, cardId })
    publishWorkspaceEvent({ workspaceId: workspaceId + 9999, type: 'card.moved', boardId, cardId })
    expect(received).toEqual([{ type: 'card.moved', cardId }])
    unsub()
    publishWorkspaceEvent({ workspaceId, type: 'card.updated', boardId, cardId })
    expect(received.length).toBe(1)
  })

  it('auto-transitions referenced issue to In Review when PR opens and Done when PR merges', async () => {
    const events: string[] = []
    const unsub = subscribeWorkspaceEvents(workspaceId, evt => events.push(evt.type))
    try {
      const opened = await processGitHubWebhook('pull_request', {
        action: 'opened',
        repository: { full_name: 'hqorgs/projectshq' },
        pull_request: {
          number: 77,
          title: 'feat: implement ENG-1 auto transitions',
          body: 'Closes ENG-1',
          head: { ref: 'eng-1-auto-transitions' },
          user: { login: 'chrisbbreuer' },
          merged: false,
        },
      })
      expect(opened.handled).toBe(true)
      const afterOpen = ((await db.unsafe('SELECT column_id FROM cards WHERE id = ?', [cardId])) as unknown as Array<{ column_id: number }>)[0]
      expect(Number(afterOpen?.column_id)).toBe(reviewColId)

      const merged = await processGitHubWebhook('pull_request', {
        action: 'closed',
        repository: { full_name: 'hqorgs/projectshq' },
        pull_request: {
          number: 77,
          title: 'feat: implement ENG-1 auto transitions',
          body: 'Closes ENG-1',
          head: { ref: 'eng-1-auto-transitions' },
          user: { login: 'chrisbbreuer' },
          merged: true,
        },
      })
      expect(merged.handled).toBe(true)
      const afterMerge = ((await db.unsafe('SELECT column_id FROM cards WHERE id = ?', [cardId])) as unknown as Array<{ column_id: number }>)[0]
      expect(Number(afterMerge?.column_id)).toBe(doneColId)

      const logs = ((await db.unsafe('SELECT action, summary FROM activity_logs WHERE card_id = ? ORDER BY id ASC', [cardId])) as unknown as Array<{ action: string, summary: string }>)
      expect(logs.some(l => l.action === 'github.pr_linked' && l.summary.includes('PR #77 opened'))).toBe(true)
      expect(logs.some(l => l.action === 'github.pr_linked' && l.summary.includes('PR #77 merged'))).toBe(true)
      expect(events.filter(e => e === 'card.moved').length).toBe(2)
    }
    finally {
      unsub()
    }
  })
})
