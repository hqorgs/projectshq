import { renderTemplateString } from '@stacksjs/stx'
import { findChrome, launch, navigate, waitFor } from '@stacksjs/testing/browser'
import { expect, test } from 'bun:test'
import { resolve } from 'node:path'

// Run the actual STX client against loopback. This fixture replaces only the
// server's auth gate and omits the layout so no remote fonts or APIs are used.
test.skipIf(!findChrome())('dashboard targets only the current card and publishes only with consent', async () => {
  const path = resolve(import.meta.dir, '../../resources/views/dashboard.stx')
  const template = (await Bun.file(path).text())
    .replace(/^[\s\S]*?<script client>/, '<script server>const authenticated = true; defineClientPayload({ authenticated })</script>\n<script client>')
    .replace('@endsection', '')
  const html = await renderTemplateString(template, path)
  const board = { id: 1, name: 'Engineering', workspace_id: 5, key_prefix: 'ENG', github_repo_full_name: 'org/web' }
  const columns = [{ id: 1, board_id: 1, name: 'To do', github_state_mapping: 'open', wip_limit: 1 }]
  const cards = [1, 2].map(id => ({
    id, card_key: `ENG-${id}`, title: `Card ${id}`, revision: 3, board_id: 1, column_id: 1,
    labels: [], priority: 'high', card_type: 'task', description: 'text', sprint_id: null,
    story_points: null, due_date: null,
  }))
  const teams = [{ id: 6, name: 'Design', role: 'owner' }, { id: 7, name: 'Platform', role: 'member' }]
  const requestedTeams: Array<string | null> = []
  const workspace = {
    boards: [{ ...board, id: 99, member_user_id: 3, name: 'Private assignments' }, board], teams, team: teams[0], workspace: { id: 5, name: 'Team' },
    user: { id: 3, email: 'test@localhost', name: 'Test' },
    activities: [], stats: { totalCards: 2, openCards: 2, doneCards: 0 }, priorityBreakdown: [],
    github: { connected: true, repos: [{ id: 1, full_name: 'org/web', sync_enabled: 1, name: 'web', owner: 'org' }] },
  }
  const slow = Promise.withResolvers<void>()
  const writes: Array<{ url: string, body: unknown }> = []
  let boardReads = 0
  let firstRequested = false
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(req) {
      const url = new URL(req.url).pathname
      if (url === '/dashboard')
        return new Response(html, { headers: { 'Content-Type': 'text/html' } })
      if (url === '/api/cli/connect/request-code/describe')
        return Response.json({ app: 'Builder', projectSlug: 'web', workspaceId: 5, workspaceName: 'Team', expires_at: new Date(Date.now() + 60000).toISOString() })
      const scope = req.headers.get('X-ProjectsHQ-Team')
      if (url === '/api/workspace' || url === '/api/boards/1')
        requestedTeams.push(scope)
      if (url === '/api/workspace')
        return Response.json({ ...workspace, team: scope === '7' ? teams[1] : teams[0] })
      if (url === '/api/boards/1') {
        boardReads++
        return Response.json({ board, columns, cards, sprints: [] })
      }
      if (req.method !== 'GET') {
        writes.push({ url, body: await req.json() })
        if (url.endsWith('/push-github'))
          return Response.json({ action: 'updated', card: { ...cards[1], revision: 4, description: 'Teammate changed this' } })
        if (url === '/api/cards/1/move')
          cards.reverse()
        if (url.endsWith('/approve'))
          return Response.json({ ok: true })
        return Response.json({ card: cards[1] })
      }
      if (url === '/api/cards/1') {
        firstRequested = true
        await slow.promise
      }
      if (url.startsWith('/api/cards/'))
        return Response.json({ card: cards.find(c => c.id === Number(url.slice(-1))), comments: [], checklists: [], deployments: [] })
      return new Response(null, { status: 204 })
    },
  })
  const { cdp, close } = await launch({ shared: false })
  const read = (expr: string) => cdp.evaluate(expr)
  const ready = (expr: string) => waitFor(() => read(expr), 4000, { label: expr })
  try {
    await navigate(cdp, `${server.url}dashboard?connect=request-code`)
    await ready('!!document.querySelector("[data-card-id]")')
    expect(await read('document.body.innerText.includes("Private assignments")')).toBe(false)
    await read('document.querySelector("[data-card-id]").focus()')
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: "\r", windowsVirtualKeyCode: 13 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
    await waitFor(() => firstRequested, 3000)
    await ready('document.activeElement.getAttribute("aria-label") === "Close"')
    await read('document.activeElement.click()')
    await ready('!document.querySelector("[role=dialog]")')
    await ready('document.activeElement.getAttribute("data-card-id") === "1"')
    await read(`document.querySelector('[data-card-id="2"]').focus()`)
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32 })
    await ready(`document.querySelector('[aria-label="Card title"]')?.value === 'Card 2'`)
    slow.resolve()
    await read(`(() => {
      const input = document.querySelector('[aria-label="Card title"]')
      input.value = 'Edited'
      input.dispatchEvent(new Event('input', { bubbles: true }))
      Array.from(document.querySelectorAll('button')).find(el => el.innerText === 'Save').click()
    })()`)
    await waitFor(() => boardReads === 2)
    expect(writes).toEqual([{ url: '/api/cards/2', body: { title: 'Edited', revision: 3 } }])
    await read('document.querySelector("[aria-label=Close]").click()')
    await ready('!document.querySelector("[role=dialog]")')
    await read('Array.from(document.querySelectorAll("button")).find(el => el.innerText.startsWith("Overview")).click()')
    await ready(`!!document.querySelector('[aria-label="Quick capture title"]')`)
    expect(await read(`document.querySelector('[aria-label="Quick capture title"]').form.querySelector('[type=checkbox]').checked`)).toBe(false)
    await read(`(() => {
      const input = document.querySelector('[aria-label="Quick capture title"]')
      input.value = 'Private draft'
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.form.requestSubmit()
    })()`)
    await waitFor(() => boardReads >= 3)
    await ready(`!document.querySelector('[aria-label="Quick capture title"]').value`)
    expect(writes[1]).toEqual({
      url: '/api/boards/1/cards',
      body: { title: 'Private draft', priority: 'medium', column_id: 1, sprint_id: null, post_to_github: false },
    })
    expect(boardReads).toBe(3)
    await read('Array.from(document.querySelectorAll("nav button")).find(el => el.innerText.startsWith("Board")).click()')
    await ready(`!!document.querySelector('[aria-label="Move down"]')`)
    await read(`document.querySelector('[aria-label="Move down"]').click()`)
    await ready('document.querySelector("[data-card-id]")?.getAttribute("data-card-id") === "2"')
    await ready('document.activeElement.getAttribute("data-card-id") === "1"')
    expect(writes[2]).toEqual({ url: '/api/cards/1/move', body: { column_id: 1, position: 1, revision: 3 } })
    expect(await read('document.body.innerText.includes("Allow Builder")')).toBe(true)
    expect(await read('Array.from(document.querySelectorAll("button")).find(el => el.innerText === "Approve").disabled')).toBe(true)
    await read(`(() => {
      const code = document.getElementById('cli-confirm')
      code.value = 'ABC123'
      code.dispatchEvent(new Event('input', { bubbles: true }))
    })()`)
    await ready('!Array.from(document.querySelectorAll("button")).find(el => el.innerText === "Approve").disabled')
    await read('Array.from(document.querySelectorAll("button")).find(el => el.innerText === "Approve").click()')
    await ready('document.body.innerText.includes("Approved Builder")')
    expect(writes[3]).toEqual({ url: '/api/cli/connect/request-code/approve', body: { confirm: 'ABC123', workspaceId: 5 } })
    const clickButton = (label: string) => read(`Array.from(document.querySelectorAll('button')).find(el => el.innerText === '${label}').click()`)
    await read(`document.querySelector('[data-card-id="1"]').click()`)
    await ready(`!!document.querySelector('[aria-label="Card title"]')`)
    await read(`(() => {
      const title = document.querySelector('[aria-label="Card title"]')
      title.value = 'Keep my draft'
      title.dispatchEvent(new Event('input', { bubbles: true }))
    })()`)
    await clickButton('Post as GitHub Issue')
    await ready('document.body.innerText.includes("Someone else edited")')
    await clickButton('Review my changes on latest version')
    await ready(`document.querySelector('[aria-label="Description"]').value === 'Teammate changed this'`)
    expect(await read(`document.querySelector('[aria-label="Card title"]').value`)).toBe('Keep my draft')
    await read('document.querySelector("[aria-label=Close]").click()')
    await ready('!document.querySelector("[role=dialog]")')
    await read('Array.from(document.querySelectorAll("nav button")).find(el => el.innerText.startsWith("List")).click()')
    await ready(`!!document.querySelector('[aria-label="Select ENG-1"]')`)
    await read(`document.querySelector('[aria-label="Select ENG-1"]').click()`)
    await ready('Array.from(document.querySelectorAll("button")).some(b => b.innerText === "Archive")')
    await clickButton('Archive')
    await ready('document.body.innerText.includes("Confirm archive of 1")')
    await read(`document.querySelector('[aria-label="Select ENG-2"]').click()`)
    await ready('!document.body.innerText.includes("Confirm archive")')
    expect(writes.some(w => w.url === '/api/cards/bulk')).toBe(false)
    await read(`document.querySelector('[aria-label="Switch team"]').click()`)
    await ready(`!!document.querySelector('a[href="/dashboard?team=7"]')`)
    requestedTeams.length = 0
    await read(`document.querySelector('a[href="/dashboard?team=7"]').click()`)
    await ready(`document.querySelector('[aria-label="Switch team"]')?.innerText.includes("Platform")`)
    expect(requestedTeams.slice(0, 2)).toEqual(['7', '7'])
    // Linear keyboard workflows: C quick-create, Meta+K command menu, ? shortcuts
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'c', code: 'KeyC', text: 'c', windowsVirtualKeyCode: 67 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'c', code: 'KeyC', windowsVirtualKeyCode: 67 })
    await ready(`!!document.querySelector('[aria-label="New issue title"]')`)
    await read(`(() => {
      const input = document.querySelector('[aria-label="New issue title"]')
      input.value = 'Keyboard created issue'
      input.dispatchEvent(new Event('input', { bubbles: true }))
      input.form.requestSubmit()
    })()`)
    await waitFor(() => writes.some(w => w.url === '/api/boards/1/cards' && (w.body as Record<string, unknown>).title === 'Keyboard created issue'))
    await ready(`!document.querySelector('[aria-label="New issue title"]')`)
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'k', code: 'KeyK', modifiers: 4, windowsVirtualKeyCode: 75 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'k', code: 'KeyK', modifiers: 4, windowsVirtualKeyCode: 75 })
    await ready(`!!document.querySelector('[aria-label="Search commands"]')`)
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    await ready(`!document.querySelector('[aria-label="Search commands"]')`)
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: '?', code: 'Slash', text: '?', modifiers: 8, windowsVirtualKeyCode: 191 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: '?', code: 'Slash', modifiers: 8, windowsVirtualKeyCode: 191 })
    await ready(`!!document.querySelector('[role="dialog"][aria-label="Keyboard shortcuts"]')`)
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    await ready(`!document.querySelector('[role="dialog"][aria-label="Keyboard shortcuts"]')`)
    expect(cdp.errors).toEqual([])
  }
  finally {
    slow.resolve()
    server.stop(true)
    await close()
  }
}, 30000)
