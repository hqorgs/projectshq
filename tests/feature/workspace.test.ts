import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { db } from '@stacksjs/database'
import { refreshDatabase } from '@stacksjs/testing/database'
import { createDefaultColumns, ensureUserWorkspace, findOwnedBoard } from '../../app/Support/access'

describe('ProjectsHQ local SQLite workspace and boards', () => {
  const email = `workspace-${Date.now()}@projectshq.test`
  let userId = 0
  let workspaceId = 0

  beforeAll(async () => {
    await refreshDatabase()
    const now = new Date().toISOString()
    await db.unsafe(
      'INSERT INTO users (name, email, password, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      ['Board Owner', email, 'hashed-password', now, now],
    )
    const u = ((await db.unsafe('SELECT id FROM users WHERE email = ? LIMIT 1', [email])) as unknown as Array<{ id: number }>)[0]
    userId = u!.id
  })

  afterAll(async () => {
    await db.unsafe('DELETE FROM activity_logs WHERE workspace_id = ?', [workspaceId])
    await db.unsafe('DELETE FROM cards WHERE board_id IN (SELECT id FROM boards WHERE workspace_id = ?)', [workspaceId])
    await db.unsafe('DELETE FROM sprints WHERE board_id IN (SELECT id FROM boards WHERE workspace_id = ?)', [workspaceId])
    await db.unsafe('DELETE FROM board_columns WHERE board_id IN (SELECT id FROM boards WHERE workspace_id = ?)', [workspaceId])
    await db.unsafe('DELETE FROM boards WHERE workspace_id = ?', [workspaceId])
    await db.unsafe('DELETE FROM workspaces WHERE id = ?', [workspaceId])
    await db.unsafe('DELETE FROM users WHERE id = ?', [userId])
  })

  it('auto-provisions default workspace, starter board, 5 Kanban columns, sprint, and starter cards idempotently', async () => {
    const first = await ensureUserWorkspace({ id: userId, name: 'Board Owner', email })
    const second = await ensureUserWorkspace({ id: userId, name: 'Board Owner', email })
    workspaceId = first.id

    expect(first.id).toBe(second.id)
    expect(first.name).toBe('HQ Engineering')

    const boards = ((await db.unsafe('SELECT * FROM boards WHERE workspace_id = ?', [workspaceId])) as unknown as any[]) ?? []
    expect(boards.length).toBe(1)
    expect(boards[0].key_prefix).toBe('PHQ')

    const owned = await findOwnedBoard(userId, boards[0].id)
    expect(owned?.id).toBe(boards[0].id)
    expect(await findOwnedBoard(userId + 99999, boards[0].id)).toBeNull()

    const cols = ((await db.unsafe('SELECT * FROM board_columns WHERE board_id = ? ORDER BY position ASC', [boards[0].id])) as unknown as any[]) ?? []
    expect(cols.map(c => c.slug)).toEqual(['backlog', 'to-do', 'in-progress', 'in-review', 'done'])

    const cards = ((await db.unsafe('SELECT * FROM cards WHERE board_id = ?', [boards[0].id])) as unknown as any[]) ?? []
    expect(cards.length).toBe(4)
  })

  it('creates default 5 Kanban columns for additional boards', async () => {
    const now = new Date().toISOString()
    await db.unsafe(
      `INSERT INTO boards (workspace_id, name, slug, key_prefix, icon, color, default_view, next_card_number, is_archived, position, created_at, updated_at)
       VALUES (?, 'Mobile App', 'mobile-app', 'MOB', 'i-hugeicons-kanban', '#7c3aed', 'board', 1, 0, 1, ?, ?)`,
      [workspaceId, now, now],
    )
    const b = ((await db.unsafe('SELECT id FROM boards WHERE workspace_id = ? AND slug = ? LIMIT 1', [workspaceId, 'mobile-app'])) as unknown as Array<{ id: number }>)[0]
    const cols = await createDefaultColumns(b!.id)
    expect(cols.length).toBe(5)
    expect(cols[4]?.github_state_mapping).toBe('closed')
  })
})
