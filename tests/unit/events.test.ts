import { expect, it } from 'bun:test'
import { db } from '@stacksjs/database'
import { route } from '@stacksjs/router'
import { refreshDatabase } from '@stacksjs/testing/database'
import { mintPersonalAccessTokenByEmail } from '../../app/Commands/AuthToken'
import { getWorkspaceEventsSince, hasStreamGap, latestEventId, publishWorkspaceEvent } from '../../app/Support/events'

await route.importRoutes()

const publish = (workspaceId: number, count = 1) => {
  for (let i = 0; i < count; i++)
    publishWorkspaceEvent({ type: 'card.updated', workspaceId, cardId: i })
}

it('replays what a client missed and has no gap to report', () => {
  const start = latestEventId()
  expect(hasStreamGap(71, start)).toBe(false)
  publish(71, 3)
  expect(hasStreamGap(71, start)).toBe(false)
  expect(getWorkspaceEventsSince(71, start)).toHaveLength(3)
})

it('notices an ID from before a restart, however many events have passed since', () => {
  publish(72, 50)
  expect(hasStreamGap(72, 5)).toBe(true)
  expect(hasStreamGap(72, latestEventId() + 1)).toBe(true)
  expect(hasStreamGap(72, 0)).toBe(false)
})

it('notices when more events passed than it keeps, for that workspace only', () => {
  publish(73)
  const seen = latestEventId()
  publish(73, 200)
  expect(hasStreamGap(73, seen)).toBe(false)
  publish(73, 1)
  expect(hasStreamGap(73, seen)).toBe(true)
  expect(hasStreamGap(74, seen)).toBe(false)
})

it('replays missed events over SSE using both Last-Event-ID header and lastEventId query param', async () => {
  await refreshDatabase()
  const now = new Date().toISOString()
  await db.unsafe('INSERT INTO users (id, name, email, password, created_at, updated_at) VALUES (1, ?, ?, ?, ?, ?)', ['Stream User', 'sse@test.local', 'hash', now, now])
  const token = (await mintPersonalAccessTokenByEmail({ email: 'sse@test.local', name: 'sse', scopes: ['*'] })).access_token
  const wsRes = await route.handleRequest(new Request('http://localhost/api/workspace', {
    headers: { accept: 'application/json', authorization: `Bearer ${token}` },
  }))
  const wsId = ((await wsRes.json()) as any).workspace.id as number

  const cursor = latestEventId()
  publishWorkspaceEvent({ type: 'card.moved', workspaceId: wsId, cardId: 42 })
  publishWorkspaceEvent({ type: 'comment.created', workspaceId: wsId, cardId: 42 })

  for (const req of [
    new Request('http://localhost/api/events/stream', {
      headers: { 'authorization': `Bearer ${token}`, 'last-event-id': String(cursor) },
    }),
    new Request(`http://localhost/api/events/stream?lastEventId=${cursor}`, {
      headers: { authorization: `Bearer ${token}` },
    }),
  ]) {
    const controller = new AbortController()
    const res = await route.handleRequest(new Request(req, { signal: controller.signal }))
    expect(res.status).toBe(200)
    const reader = res.body!.getReader()
    const decoder = new TextDecoder()
    let text = ''
    try {
      while (!text.includes('event: comment.created')) {
        const { done, value } = await reader.read()
        if (done)
          break
        text += decoder.decode(value, { stream: true })
      }
    }
    finally {
      controller.abort()
      await reader.cancel().catch(() => {})
    }
    expect(text).toContain('event: connected')
    expect(text).toContain('event: card.moved')
    expect(text).toContain('event: comment.created')
  }
})
