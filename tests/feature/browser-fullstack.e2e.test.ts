import { db } from '@stacksjs/database'
import { route } from '@stacksjs/router'
import { findChrome, launch, navigate, waitFor } from '@stacksjs/testing/browser'
import { refreshDatabase } from '@stacksjs/testing/database'
import { expect, test } from 'bun:test'
import { renderDashboard } from '../support/dashboard'
import { mintPersonalAccessTokenByEmail } from '../../app/Commands/AuthToken'
import { parseCookieHeader } from '../../app/Support/web-theme'

// Registered the way the app does it, `/api` prefix included, so files sharing a process agree on the paths.
await route.importRoutes()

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

  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(req) {
      const url = new URL(req.url)
      if (url.pathname === '/dashboard') {
        const rendered = await renderDashboard(parseCookieHeader(req.headers.get('cookie')))
        // Signed in by cookie, as a browser is. Only a cookie can be sent by another site, so only it needs the CSRF check below.
        return new Response(rendered, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Set-Cookie': `auth-token=${encodeURIComponent(bearer1)}; Path=/; HttpOnly; SameSite=Lax` } })
      }
      if (url.pathname.startsWith('/api/')) {
        const headers = new Headers(req.headers)
        if (!headers.has('origin'))
          headers.set('origin', url.origin)
        const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.arrayBuffer()
        return route.handleRequest(new Request(url, { method: req.method, headers, body, signal: req.signal }))
      }
      if (url.pathname === '/favicon.ico')
        return new Response(null, { status: 204 })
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

    // 4. Open Command Menu (⌘K), verify FTS5 search dialog opens cleanly, then close it
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'k', code: 'KeyK', modifiers: 4 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'k', code: 'KeyK', modifiers: 4 })
    await ready(`!!document.querySelector('#commands input, [role="dialog"] input[type="search"], [role="dialog"] input')`, 4000)
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })

    // 5. Exercise real FTS5 Search, Saved View & CSV Export from inside Chrome's fetch context
    // A cookie-carrying write needs the CSRF header, exactly as the dashboard's own client sends it.
    const roundtrip = await read(`(async () => {
      const csrf = document.cookie.match(/(?:^|;\\s*)X-CSRF-Token=([^;]+)/)?.[1] ?? ''
      const s = await (await fetch('/api/search?q=Live+Browser&priority=urgent')).json()
      const saveView = headers => fetch('/api/views', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ name: 'Chrome View', board_id: ${boardId}, filters: { priority: 'urgent' } }),
      })
      const forged = await saveView({})
      const saved = await saveView({ 'X-CSRF-Token': csrf })
      const csv = await (await fetch('/api/boards/${boardId}/export?format=csv')).text()
      return {
        found: Boolean(s.results?.some(c => c.title === 'Live Browser SSE Issue')),
        forged: forged.status,
        saved: saved.status,
        exported: csv.includes('Live Browser SSE Issue'),
      }
    })()`)
    expect(roundtrip).toEqual({ found: true, forged: 403, saved: 201, exported: true })

    // 6. Switch across List, Cycles, Roadmap, and Inbox sections without errors
    const errorsAfterCsrfProbe = cdp.errors.length
    for (const label of ['List', 'Cycles', 'Roadmap', 'Inbox']) {
      await read(`Array.from(document.querySelectorAll('nav button, aside button')).find(el => el.innerText.trim().startsWith('${label}'))?.click()`)
      await Bun.sleep(100)
    }

    // 7. Verify shared Rex Appearance picker updates <style data-projectshq-theme> live and persists via cookie across reload
    await read(`document.querySelector('[aria-label="Appearance and themes"]')?.click()`)
    await ready(`document.querySelectorAll('.theme-card').length === 41`, 5000)
    const beforeCss = await read(`document.querySelector('style[data-projectshq-theme]')?.textContent || ''`) as string
    await read(`Array.from(document.querySelectorAll('.theme-card')).find(el => el.innerText.includes('Alpine Milk'))?.click()`)
    await waitFor(async () => {
      const nextCss = await read(`document.querySelector('style[data-projectshq-theme]')?.textContent || ''`) as string
      return nextCss.length > 0 && nextCss !== beforeCss
    }, 5000, { label: 'theme CSS updated live' })
    const savedCookie = await read(`document.cookie`) as string
    expect(savedCookie).toContain('projectshq_theme_light=alpine-milk')

    await navigate(cdp, `${server.url}dashboard`)
    await ready('document.querySelectorAll("[data-card-id]").length >= 4', 8000)
    const reloadedCss = await read(`document.querySelector('style[data-projectshq-theme]')?.textContent || ''`) as string
    expect(reloadedCss).not.toBe(beforeCss)

    // 8. Create a new shared team workspace from the sidebar team switcher UI
    await read(`document.querySelector('[aria-label="Switch team"]')?.click()`)
    await ready(`Array.from(document.querySelectorAll('button')).some(el => el.innerText.includes('New Team'))`, 4000)
    await read(`Array.from(document.querySelectorAll('button')).find(el => el.innerText.includes('New Team'))?.click()`)
    await ready(`!!document.getElementById('newTeamName')`, 4000)
    await read(`(() => {
      const input = document.getElementById('newTeamName')
      input.value = 'HQ Core Team'
      input.dispatchEvent(new Event('input', { bubbles: true }))
      const desc = document.getElementById('newTeamDesc')
      desc.value = 'Shared roadmap for Glenn and Chris'
      desc.dispatchEvent(new Event('input', { bubbles: true }))
      input.form.requestSubmit()
    })()`)
    await ready(`!document.getElementById('create-team')`, 5000)
    await ready(`document.querySelector('[aria-label="Switch team"]')?.innerText.includes('HQ Core Team')`, 5000)
    const teamUrl = await read(`window.location.search`) as string
    expect(teamUrl).toMatch(/^\?team=\d+$/)
    expect(cdp.errors.slice(errorsAfterCsrfProbe)).toEqual([])
  }
  finally {
    await close().catch(() => {})
    server.stop(true)
  }
}, 45_000)
