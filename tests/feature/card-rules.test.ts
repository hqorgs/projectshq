import { beforeEach, expect, it } from 'bun:test'
import { db } from '@stacksjs/database'
import { route } from '@stacksjs/router'
import { refreshDatabase } from '@stacksjs/testing/database'
import { mintPersonalAccessTokenByEmail } from '../../app/Commands/AuthToken'

await route.importRoutes()

const origin = 'http://localhost'
let token = ''
let boardId = 0
let columns: any[] = []

async function request(path: string, method = 'GET', data?: unknown, status = 200) {
  const headers = new Headers({ 'accept': 'application/json', 'content-type': 'application/json', origin, 'authorization': `Bearer ${token}` })
  const res = await route.handleRequest(new Request(new URL(path, origin), { method, headers, body: data ? JSON.stringify(data) : undefined }))
  const json = await res.json() as any
  expect(res.status, json.error || json.message || path).toBe(status)
  return json
}

const rows = async (sql: string, params: unknown[] = []) => await db.unsafe(sql, params) as unknown as any[]

beforeEach(async () => {
  await refreshDatabase()
  const email = 'rules@example.test'
  await db.unsafe('INSERT INTO users (id,name,email,password) VALUES (1,?,?,?)', ['Alex', email, 'unused'])
  token = (await mintPersonalAccessTokenByEmail({ email, name: 'test', scopes: ['*'] })).access_token
  const workspace = await request('/api/workspace')
  boardId = workspace.boards[0].id
  columns = (await request(`/api/boards/${boardId}`)).columns
})

it('leaves a card where it was when the rest of the edit is refused', async () => {
  const card = (await request(`/api/boards/${boardId}`)).cards.find((c: any) => c.column_id !== columns[1].id)
  await request(`/api/cards/${card.id}`, 'PATCH', { revision: card.revision, column_id: columns[1].id, parent_card_id: 99999 }, 422)
  expect((await rows('SELECT column_id, position FROM cards WHERE id = ?', [card.id]))[0]).toEqual({ column_id: card.column_id, position: card.position })
})

it('uses no card key for an issue it refuses to create', async () => {
  const path = `/api/boards/${boardId}/cards`
  const before = (await request(path, 'POST', { title: 'One' }, 201)).card.card_key
  await request(path, 'POST', { title: 'Refused', parent_card_id: 99999 }, 422)
  const after = (await request(path, 'POST', { title: 'Two' }, 201)).card.card_key
  expect(Number(after.split('-')[1])).toBe(Number(before.split('-')[1]) + 1)
})

it('puts cards restored in bulk at the end of their lane', async () => {
  const make = async (title: string) => (await request(`/api/boards/${boardId}/cards`, 'POST', { title, column_id: columns[1].id }, 201)).card.id
  const ids = [await make('A'), await make('B'), await make('C')]
  await request('/api/cards/bulk', 'POST', { ids: [ids[0]], archive: true })
  await request('/api/cards/bulk', 'POST', { ids: [ids[0]], archive: false })
  const lane = await rows('SELECT id, position FROM cards WHERE column_id = ? AND is_archived = 0 ORDER BY position, id', [columns[1].id])
  expect(lane.at(-1).id).toBe(ids[0])
  expect(lane.map(card => card.position)).toEqual(lane.map((_, index) => index))
})

it('tells every board that a bulk edit changed', async () => {
  const { getWorkspaceEventsSince } = await import('../../app/Support/events')
  const other = (await request('/api/boards', 'POST', { name: 'Second' }, 201)).board
  const one = (await request(`/api/boards/${boardId}/cards`, 'POST', { title: 'A' }, 201)).card.id
  const two = (await request(`/api/boards/${other.id}/cards`, 'POST', { title: 'B' }, 201)).card.id
  const bulkEvents = () => getWorkspaceEventsSince(other.workspace_id, 1).filter((event: any) => event.type === 'card.bulk')
  const before = bulkEvents().length
  await request('/api/cards/bulk', 'POST', { ids: [one, two], priority: 'urgent' })
  const bulk = bulkEvents().slice(before)
  expect(new Set(bulk.map((event: any) => event.boardId))).toEqual(new Set([boardId, other.id]))
})

it('counts neither canceled work as delivered nor blank due dates as overdue', async () => {
  const sprint = (await request(`/api/boards/${boardId}/sprints`, 'POST', { name: 'Next' }, 201)).sprint
  const open = columns.find(col => col.state_category !== 'canceled' && col.github_state_mapping !== 'closed')
  const canceled = columns.find(col => col.id !== open.id && col.github_state_mapping === 'closed')
  await db.unsafe('UPDATE board_columns SET state_category = \'canceled\' WHERE id = ?', [canceled.id])
  for (const col of [open, canceled])
    await request(`/api/boards/${boardId}/cards`, 'POST', { title: col.name, column_id: col.id, sprint_id: sprint.id, story_points: 5 }, 201)
  const burndown = await request(`/api/sprints/${sprint.id}/burndown`)
  expect(burndown).toMatchObject({ total_scope: 5, measure: 'points' })

  await db.unsafe('UPDATE cards SET due_date = \'\'')
  expect((await request('/api/workspace/analytics')).overdue_cards).toBe(0)
})

it('shows sub-issue and blocked counts in My Issues', async () => {
  const path = `/api/boards/${boardId}/cards`
  const parent = (await request(path, 'POST', { title: 'Parent', assignee_user_id: 1 }, 201)).card
  await request(path, 'POST', { title: 'Child', parent_card_id: parent.id }, 201)
  const mine = await request('/api/me/issues')
  expect(JSON.stringify(mine)).toContain('"sub_issue_total":1')
})

it('imports what it can and says how much it left out', async () => {
  const issues = Array.from({ length: 252 }, (_, index) => ({ title: `Issue ${index}`, priority: 'Blocker', type: 'Bug' }))
  const result = await request(`/api/boards/${boardId}/import`, 'POST', { issues }, 201)
  expect(result).toMatchObject({ imported: 250, skipped: 2 })
  expect(result.cards[0]).toMatchObject({ priority: 'urgent', card_type: 'bug' })
})

it('invites someone again after the first invitation expired', async () => {
  await db.unsafe('INSERT INTO teams (id, name) VALUES (33, \'Studio\')')
  await db.unsafe('INSERT INTO team_members (team_id, user_id, role, status) VALUES (33, 1, \'owner\', \'active\')')
  const invite = { email: 'sam@example.test' }
  await request('/api/team/invitations', 'POST', invite, 201)
  await request('/api/team/invitations', 'POST', invite, 409)
  await db.unsafe('UPDATE team_invitations SET expires_at = \'2020-01-01T00:00:00.000Z\'')
  await request('/api/team/invitations', 'POST', invite, 201)
})

it('keeps the role of a member who opens an invitation', async () => {
  const { createHash } = await import('node:crypto')
  await db.unsafe('INSERT INTO teams (id, name) VALUES (33, \'Studio\')')
  await db.unsafe('INSERT INTO team_members (team_id, user_id, role, status) VALUES (33, 1, \'owner\', \'active\')')
  const secret = 'a'.repeat(64)
  await db.unsafe(
    'INSERT INTO team_invitations (uuid, team_id, email, role, token_hash, invited_by_user_id, status, expires_at) VALUES (\'u\', 33, \'rules@example.test\', \'member\', ?, 1, \'pending\', \'2999-01-01T00:00:00.000Z\')',
    [createHash('sha256').update(secret).digest('hex')],
  )
  expect((await request('/api/team/invitations/accept', 'POST', { token: secret })).role).toBe('owner')
  expect(await rows('SELECT role FROM team_members WHERE team_id = 33')).toEqual([{ role: 'owner' }])
})

it('treats a malformed session cookie as signed out', async () => {
  const res = await route.handleRequest(new Request(`${origin}/api/workspace`, { headers: { accept: 'application/json', cookie: 'auth-token=%E0%A4%A' } }))
  expect(res.status).toBe(401)
})

it('sends bulk changes that GitHub shows to the linked issue, and no others', async () => {
  const { encryptSecret } = await import('../../app/Support/crypto')
  const card = (await request(`/api/boards/${boardId}/cards`, 'POST', { title: 'Linked' }, 201)).card
  const [{ workspace_id: workspaceId }] = await rows('SELECT workspace_id FROM boards WHERE id = ?', [boardId])
  await db.unsafe('INSERT INTO github_connections (id, workspace_id, user_id, github_user_id, account_login, access_token, auto_push_enabled) VALUES (7, ?, 1, \'7\', \'org\', ?, 1)', [workspaceId, encryptSecret('test-token')])
  await db.unsafe('INSERT INTO github_repos (id, connection_id, github_repo_id, full_name, owner, name, sync_enabled) VALUES (7, 7, \'72\', \'org/demo\', \'org\', \'demo\', 1)')
  await db.unsafe('UPDATE cards SET github_issue_number = 5, github_issue_id = \'50\', github_repo = \'org/demo\', github_repo_id = \'72\', github_workspace_id = ?, assignee_user_id = 1, assignee_name = \'Alex\' WHERE id = ?', [workspaceId, card.id])

  const sent: any[] = []
  const realFetch = globalThis.fetch
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    expect(String(url)).toContain('/repos/org/demo/issues/5')
    sent.push(JSON.parse(String(init?.body)))
    return Response.json({ id: 50, number: 5, title: 'Linked', body: '', state: 'open', labels: [], html_url: 'https://github.com/org/demo/issues/5', updated_at: new Date().toISOString() })
  }) as unknown as typeof fetch
  try {
    const labeled = await request('/api/cards/bulk', 'POST', { ids: [card.id], add_labels: [{ name: 'perf', color: '#22c55e' }] })
    expect(labeled.errors).toEqual([])
    expect(sent).toHaveLength(1)
    expect(sent[0].labels).toContain('perf')

    await request('/api/cards/bulk', 'POST', { ids: [card.id], assignee_name: 'Someone else' })
    expect(sent).toHaveLength(2)
    expect(await rows('SELECT assignee_user_id, assignee_name FROM cards WHERE id = ?', [card.id])).toEqual([{ assignee_user_id: null, assignee_name: 'Someone else' }])

    await request('/api/cards/bulk', 'POST', { ids: [card.id], priority: 'urgent' })
    expect(sent).toHaveLength(2)
  }
  finally {
    globalThis.fetch = realFetch
  }
})
