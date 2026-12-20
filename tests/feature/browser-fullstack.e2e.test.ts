import { resolve } from 'node:path'
import { db } from '@stacksjs/database'
import { route } from '@stacksjs/router'
import { renderTemplateString } from '@stacksjs/stx'
import { findChrome, launch, navigate, waitFor } from '@stacksjs/testing/browser'
import { refreshDatabase } from '@stacksjs/testing/database'
import { expect, test } from 'bun:test'
import { mintPersonalAccessTokenByEmail } from '../../app/Commands/AuthToken'
import '../../routes/api'
import '../../routes/hq'

test.skipIf(!findChrome())('Layer 4: Live Full-Stack Server + Real Headless Chrome E2E', async () => {
  await refreshDatabase()
  const now = new Date().toISOString()
  await db.unsafe(
    'INSERT INTO users (id, name, email, password, created_at, updated_at) VALUES (1, ?, ?, ?, ?, ?)',
    ['Chrome E2E User', 'chrome@rc.test', 'hash', now, now],
  )
  await db.unsafe(
    'INSERT INTO users (id, name, email, password, created_at, updated_at) VALUES (2, ?, ?, ?, ?, ?)',
    ['Teammate User', 'teammate@rc.test', 'hash', now, now],
  )
  await db.unsafe(
    'INSERT INTO teams (id, uuid, name, member_count, status, created_at, updated_at) VALUES (1, ?, ?, 2, ?, ?, ?)',
    ['team-e2e', 'E2E Team', 'active', now, now],
  )
  await db.unsafe(
    'INSERT INTO team_members (uuid, team_id, user_id, role, status, created_at, updated_at) VALUES (?, 1, 1, ?, ?, ?, ?)',
    ['tm-e2e-1', 'owner', 'active', now, now],
  )
  await db.unsafe(
    'INSERT INTO team_members (uuid, team_id, user_id, role, status, created_at, updated_at) VALUES (?, 1, 2, ?, ?, ?, ?)',
    ['tm-e2e-2', 'admin', 'active', now, now],
  )
  const bearer1 = (await mintPersonalAccessTokenByEmail({ email: 'chrome@rc.test', name: 'browser-e2e', scopes: ['*'] })).access_token
  const bearer2 = (await mintPersonalAccessTokenByEmail({ email: 'teammate@rc.test', name: 'teammate-e2e', scopes: ['*'] })).access_token

  const dashPath = resolve(import.meta.dir, '../../resources/views/dashboard.stx')
  const template = (await Bun.file(dashPath).text())
    .replace(/^[\s\S]*?<script client>/, '<script server>const authenticated = true; defineClientPayload({ authenticated })</script>\n<script client>')
    .replace('@endsection', '')
  const html = await renderTemplateString(template, dashPath)

  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(req) {
      const url = new URL(req.url)
      if (url.pathname === '/dashboard')
        return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
      if (url.pathname.startsWith('/api/')) {
        const stripped = new URL(url.pathname.replace(/^\/api/, '') + url.search, url.origin)
        const headers = new Headers(req.headers)
        if (!headers.has('authorization'))
          headers.set('authorization', `Bearer ${bearer1}`)
        if (!headers.has('origin'))
          headers.set('origin', url.origin)
        const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.arrayBuffer()
        return route.handleRequest(new Request(stripped, { method: req.method, headers, body, signal: req.signal }))
      }
      return new Response('Not found', { status: 404 })
    },
  })

  const { cdp, close } = await launch({ shared: false })
  const read = (expr: string) => cdp.evaluate(expr)
  const ready = (expr: string, ms = 8000) => waitFor(() => read(expr), ms, { label: expr })

  try {
    // 1. Live /api/health?deep=1 and /api/version over real HTTP loopback
    const health = await (await fetch(`${server.url}api/health?deep=1`)).json() as any
    expect(health.ok).toBe(true)
    const ver = await (await fetch(`${server.url}api/version`)).json() as any
    expect(ver.version).toBe('1.0.0')

    // 2. Open real /dashboard in headless Chrome backed by live SQLite API
    await navigate(cdp, `${server.url}dashboard`)
    await ready('document.querySelectorAll("[data-card-id]").length >= 4', 8000)

    const initialCount = await read('document.querySelectorAll("[data-card-id]").length') as number
    expect(initialCount).toBeGreaterThanOrEqual(4)

    // Give EventSource a moment to attach
    await Bun.sleep(250)

    // 3. Teammate (User 2) creates a card via real HTTP POST -> User 1's Chrome receives live SSE and updates DOM!
    const ws = await (await fetch(`${server.url}api/workspace`, {
      headers: { authorization: `Bearer ${bearer2}` },
    })).json() as any
    const boardId = ws.boards[0].id
    const board = await (await fetch(`${server.url}api/boards/${boardId}`, {
      headers: { authorization: `Bearer ${bearer2}` },
    })).json() as any
    const created = await (await fetch(`${server.url}api/boards/${boardId}/cards`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', authorization: `Bearer ${bearer2}` },
      body: JSON.stringify({
        title: 'Live Browser SSE Issue',
        column_id: board.columns[0].id,
        priority: 'urgent',
      }),
    })).json() as any
    expect(created.card.title).toBe('Live Browser SSE Issue')

    // Verify User 1's live Chrome DOM automatically renders User 2's card via real SSE!
    await ready(`document.body.innerText.includes('Live Browser SSE Issue')`, 8000)

    // 4. Open Command Menu (⌘K) and verify FTS5 search dialog opens cleanly
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'k', code: 'KeyK', modifiers: 4 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'k', code: 'KeyK', modifiers: 4 })
    await ready(`!!document.querySelector('#commands input, [role="dialog"] input[type="search"], [role="dialog"] input')`, 4000)

    // 5. Exercise real FTS5 Search, Saved View & CSV Export from inside Chrome's fetch context
    const browserRoundtripOk = await read(`(async () => {
      const s = await (await fetch('/api/search?q=Live+Browser&priority=urgent')).json()
      if (!s.results?.some(c => c.title === 'Live Browser SSE Issue')) return false
      const r = await fetch('/api/views', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Chrome View', board_id: ${boardId}, filters: { priority: 'urgent' } }),
      })
      if (!r.ok) return false
      const d = await r.json()
      const csv = await (await fetch('/api/boards/${boardId}/export?format=csv')).text()
      return Boolean(d.view?.id) && csv.includes('Live Browser SSE Issue')
    })()`)
    expect(browserRoundtripOk).toBe(true)
  }
  finally {
    await close().catch(() => {})
    server.stop(true)
  }
}, 45_000)
