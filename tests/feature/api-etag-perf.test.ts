import { beforeEach, expect, it } from 'bun:test'
import { db } from '@stacksjs/database'
import { route } from '@stacksjs/router'
import { refreshDatabase } from '@stacksjs/testing/database'
import { mintPersonalAccessTokenByEmail } from '../../app/Commands/AuthToken'

await route.importRoutes()

const origin = 'http://localhost'
let token = ''
let boardId = 0
let sprintId = 0
let cardId = 0

async function apiFetch(path: string, extraHeaders: Record<string, string> = {}, method = 'GET', body?: unknown) {
  const headers = new Headers({
    accept: 'application/json',
    'content-type': 'application/json',
    origin,
    authorization: `Bearer ${token}`,
    ...extraHeaders,
  })
  return route.handleRequest(new Request(new URL(path, origin), {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }))
}

beforeEach(async () => {
  await refreshDatabase()
  const email = 'etag@example.test'
  await db.unsafe('INSERT INTO users (id,name,email,password) VALUES (1,?,?,?)', ['Alex', email, 'unused'])
  token = (await mintPersonalAccessTokenByEmail({ email, name: 'etag-test', scopes: ['*'] })).access_token
  const ws = await (await apiFetch('/api/workspace')).json() as any
  boardId = ws.boards[0].id
  const board = await (await apiFetch(`/api/boards/${boardId}`)).json() as any
  sprintId = board.sprints[0].id
  cardId = board.cards[0].id
})

it('serves weak ETags and 304 Not Modified for every preloaded read endpoint', async () => {
  const endpoints = [
    '/api/workspace',
    `/api/cards/${cardId}`,
    `/api/boards/${boardId}/sprints`,
    `/api/boards/${boardId}/sprints/velocity`,
    `/api/sprints/${sprintId}/burndown`,
    `/api/sprints/${sprintId}/insights`,
    '/api/webhooks',
    '/api/github/status',
    '/api/github/webhooks/deliveries',
    '/api/inbox',
    '/api/triage',
    '/api/me/issues?tab=assigned',
  ]

  for (const path of endpoints) {
    const first = await apiFetch(path)
    expect(first.status, path).toBe(200)
    const etag = first.headers.get('etag')
    expect(etag, `ETag missing on ${path}`).toBeTruthy()
    const second = await apiFetch(path, { 'if-none-match': etag! })
    expect(second.status, `304 expected on ${path}`).toBe(304)
  }
})

it('truncates long card descriptions in compact My Issues responses', async () => {
  const longDesc = 'x'.repeat(1200)
  const board = await (await apiFetch(`/api/boards/${boardId}`)).json() as any
  const created = await (await apiFetch(`/api/boards/${boardId}/cards`, {}, 'POST', {
    title: 'Compact description test',
    description: longDesc,
    column_id: board.columns[0].id,
    assignee_user_id: 1,
    assignee_name: 'Alex',
  })).json() as any
  expect(created.card.id).toBeGreaterThan(0)

  const res = await (await apiFetch('/api/me/issues?tab=assigned')).json() as any
  const hit = (res.issues ?? []).find((c: any) => c.id === created.card.id)
  expect(hit).toBeDefined()
  expect(hit.description.length).toBeLessThanOrEqual(240)
})
