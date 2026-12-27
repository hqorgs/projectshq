import { beforeEach, expect, it } from 'bun:test'
import { db } from '@stacksjs/database'
import { route } from '@stacksjs/router'
import { refreshDatabase } from '@stacksjs/testing/database'
import { mintPersonalAccessTokenByEmail } from '../../app/Commands/AuthToken'
import { closeUserStreams, getWorkspaceEventsSince, latestEventId, registerStreamCloser } from '../../app/Support/events'
import { commentSnippet } from '../../app/Support/inbox'
import { isBlockedIpAddress } from '../../app/Support/webhooks'

await route.importRoutes()

const origin = 'http://localhost'
let token = ''
let workspaceId = 0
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
const add = async (title: string, column: any) => (await request(`/api/boards/${boardId}/cards`, 'POST', { title, column_id: column.id }, 201)).card
const activity = (summary: string, count = 1) => db.unsafe(
  `WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM seq WHERE n < ?)
   INSERT INTO activity_logs (workspace_id, actor_name, action, summary) SELECT ?, 'Sam', 'comment.created', ? FROM seq`,
  [count, workspaceId, summary],
)

beforeEach(async () => {
  await refreshDatabase()
  const email = 'alex@example.test'
  await db.unsafe('INSERT INTO users (id,name,email,password) VALUES (1,?,?,?)', ['Alex', email, 'unused'])
  token = (await mintPersonalAccessTokenByEmail({ email, name: 'test', scopes: ['*'] })).access_token
  const workspace = await request('/api/workspace')
  workspaceId = workspace.workspace.id
  boardId = workspace.boards[0].id
  columns = (await request(`/api/boards/${boardId}`)).columns
  await db.unsafe('DELETE FROM cards')
  await db.unsafe('DELETE FROM activity_logs')
})

it('finishes and reopens the cards in a column whose meaning changes', async () => {
  const card = await add('Ship', columns[1])
  const completedAt = async () => (await rows('SELECT completed_at FROM cards WHERE id = ?', [card.id]))[0].completed_at
  await request(`/api/columns/${columns[1].id}`, 'PATCH', { state_category: 'completed' })
  expect(await completedAt()).toBeTruthy()
  await request(`/api/columns/${columns[1].id}`, 'PATCH', { state_category: 'started' })
  expect(await completedAt()).toBeNull()
})

it('adds the cards of a deleted column after those already in the other lane', async () => {
  for (const title of ['A', 'B'])
    await add(title, columns[0])
  for (const title of ['C', 'D'])
    await add(title, columns[1])
  await request(`/api/columns/${columns[1].id}`, 'DELETE')
  const lane = await rows('SELECT title, position FROM cards WHERE column_id = ? ORDER BY position', [columns[0].id])
  expect(lane.map(card => card.title)).toEqual(['A', 'B', 'C', 'D'])
  expect(lane.map(card => card.position)).toEqual([0, 1, 2, 3])
})

it('leaves canceled work out of cycle insights', async () => {
  const { sprint } = await request(`/api/boards/${boardId}/sprints`, 'POST', { name: 'Next' }, 201)
  await add('Open', columns[1])
  const dropped = await add('Dropped', columns[2])
  await db.unsafe('UPDATE board_columns SET state_category = \'canceled\' WHERE id = ?', [dropped.column_id])
  await db.unsafe('UPDATE cards SET sprint_id = ?, story_points = 3', [sprint.id])
  expect(await request(`/api/sprints/${sprint.id}/insights`)).toMatchObject({ total_cards: 1, done_cards: 0, total_points: 3, done_points: 0 })
})

it('gives boards whose names shorten alike different key prefixes, and keeps a chosen one', async () => {
  const create = async (body: object) => (await request('/api/boards', 'POST', body, 201)).board.key_prefix
  expect(await create({ name: 'Sales Tools' })).toBe('ST')
  expect(await create({ name: 'Studio Time' })).toBe('ST2')
  expect(await create({ name: 'Slow Trains' })).toBe('ST3')
  expect(await create({ name: 'Other', key_prefix: 'ST' })).toBe('ST')
})

it('marks everything in the inbox read, past the latest hundred, and nothing outside it', async () => {
  await activity('Commented: @alex please look', 130)
  await activity('Commented: nothing for you', 120)
  expect((await request('/api/inbox')).unreadCount).toBe(130)
  expect((await request('/api/inbox/read-all', 'POST', {})).marked).toBe(130)
  expect((await request('/api/inbox')).unreadCount).toBe(0)
})

it('keeps a mention that comes late in a long comment', () => {
  expect(commentSnippet('Short @sam')).toBe('Short @sam')
  const long = commentSnippet(`Hi @kim ${'word '.repeat(40)} @sam, and @kim.`)
  expect(long).toEndWith('... @sam')
  expect(commentSnippet(`${'x'.repeat(137)} @samantha`)).toEndWith('... @samantha')
})

it('refuses a token scope it would not enforce', async () => {
  await request('/api/me/tokens', 'POST', { name: 'Reader', scopes: ['read'] }, 422)
  expect((await request('/api/me/tokens', 'POST', { name: 'Full', scopes: ['*'] }, 201)).token.scopes).toEqual(['*'])
})

it('tells open clients about new labels and a renamed workspace', async () => {
  const start = latestEventId()
  await request('/api/labels', 'POST', { name: 'Design' }, 201)
  await request('/api/workspace', 'PATCH', { name: 'Studio' })
  expect(getWorkspaceEventsSince(workspaceId, start).map(event => event.type)).toEqual(['board.updated', 'board.updated'])
})

it('closes only the streams of the person who left', () => {
  const closed: string[] = []
  const stop = [[8, 1], [8, 2], [9, 1]].map(([workspace, user]) => registerStreamCloser(() => closed.push(`${workspace}:${user}`), workspace!, user!))
  closeUserStreams(8, 1)
  expect(closed).toEqual(['8:1'])
  stop.forEach(unregister => unregister())
})

it('blocks every IPv6 form that leads to a private address', () => {
  for (const ip of ['::7f00:1', '::127.0.0.1', '::ffff:10.0.0.1', '2002:7f00:1::', '2001:0:4136:e378::1', 'fec0::1', 'fe80::1', '::1', '::'])
    expect(isBlockedIpAddress(ip), ip).toBe(true)
  for (const ip of ['2606:4700::1111', '2a00:1450:4001:80b::200e', '2001:4860:4860::8888', '::ffff:8.8.8.8'])
    expect(isBlockedIpAddress(ip), ip).toBe(false)
})
