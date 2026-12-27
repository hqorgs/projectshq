import { beforeEach, describe, expect, it } from 'bun:test'
import { db } from '@stacksjs/database'
import { route } from '@stacksjs/router'
import { refreshDatabase } from '@stacksjs/testing/database'
import { mintPersonalAccessTokenByEmail } from '../../app/Commands/AuthToken'

// Registered the way the app does it, `/api` prefix included, so files sharing a process agree on the paths.
await route.importRoutes()

const origin = 'http://localhost'
let ownerToken = ''
let otherToken = ''
let boardId = 0
let cols: Array<{ id: number, slug: string, state_category: string }> = []
let sprintId = 0

async function reqRaw(path: string, method = 'GET', data?: unknown, bearer = ownerToken, extraHeaders: Record<string, string> = {}) {
  const headers = new Headers({
    accept: 'application/json',
    origin,
    ...extraHeaders,
  })
  if (data !== undefined)
    headers.set('content-type', 'application/json')
  if (bearer)
    headers.set('authorization', `Bearer ${bearer}`)
  return route.handleRequest(new Request(new URL(path, origin), {
    method,
    headers,
    body: data !== undefined ? JSON.stringify(data) : undefined,
  }))
}

async function reqJson(path: string, method = 'GET', data?: unknown, bearer = ownerToken, expectedStatus = 200, extraHeaders: Record<string, string> = {}) {
  const res = await reqRaw(path, method, data, bearer, extraHeaders)
  const json = await res.json() as any
  expect(res.status, `${method} ${path}: ${json?.error || json?.message || ''}`).toBe(expectedStatus)
  return { res, json }
}

describe('Layer 1: 1.0 RC Full HTTP API Lifecycle & Security E2E', () => {
  beforeEach(async () => {
    await refreshDatabase()
    const now = new Date().toISOString()
    await db.unsafe('INSERT INTO users (id, name, email, password, created_at, updated_at) VALUES (1, ?, ?, ?, ?, ?)', ['Chris Owner', 'chris@rc.test', 'hash', now, now])
    await db.unsafe('INSERT INTO users (id, name, email, password, created_at, updated_at) VALUES (2, ?, ?, ?, ?, ?)', ['Bob Other', 'bob@rc.test', 'hash', now, now])
    ownerToken = (await mintPersonalAccessTokenByEmail({ email: 'chris@rc.test', name: 'owner', scopes: ['*'] })).access_token
    otherToken = (await mintPersonalAccessTokenByEmail({ email: 'bob@rc.test', name: 'other', scopes: ['*'] })).access_token

    const { json: ws } = await reqJson('/api/workspace')
    boardId = ws.boards[0].id
    const { json: board } = await reqJson(`/api/boards/${boardId}`)
    cols = board.columns
    sprintId = board.sprints[0].id
    // Ensure second tenant also has a workspace
    await reqJson('/api/workspace', 'GET', undefined, otherToken, 200)
  })

  it('serves /health, /health?deep=1 and /version with no-store headers', async () => {
    const { res: hRes, json: h } = await reqJson('/api/health', 'GET', undefined, '', 200)
    expect(h.ok).toBe(true)
    expect(hRes.headers.get('cache-control')).toContain('no-store')

    const { json: deep } = await reqJson('/api/health?deep=1', 'GET', undefined, '', 200)
    expect(deep.ok).toBe(true)
    expect(deep.deep).toBe(true)

    const { res: vRes, json: v } = await reqJson('/api/version', 'GET', undefined, '', 200)
    expect(v.name).toBe('projectshq')
    expect(v.version).toBe('1.0.0')
    expect(v.minDesktopVersion).toBe('1.0.0')
    expect(vRes.headers.get('cache-control')).toContain('no-store')
  })

  it('supports Unicode FTS5 search, multi-facet filters, and escapes LIKE wildcards safely', async () => {
    await reqJson(`/api/boards/${boardId}/cards`, 'POST', {
      title: 'Deploy café résumé pipeline',
      description: 'Supports 日本語 and 100%_exact tokens',
      column_id: cols[0]!.id,
      priority: 'urgent',
    }, ownerToken, 201)

    const { json: uni } = await reqJson(`/api/search?q=${encodeURIComponent('café')}&priority=urgent`)
    expect(uni.results.length).toBeGreaterThanOrEqual(1)
    expect(uni.results[0].title).toContain('café')

    // Wildcard injection like "%" must NOT match unrelated cards
    const { json: wild } = await reqJson(`/api/search?q=${encodeURIComponent('%%%___')}`)
    expect(wild.results.length).toBe(0)
  })

  it('runs full Triage queue lifecycle and enforces cross-tenant isolation', async () => {
    const triageCol = (await reqJson(`/api/boards/${boardId}/columns`, 'POST', {
      name: 'Triage',
      state_category: 'triage',
      color: '#f59e0b',
    }, ownerToken, 201)).json.column

    const c1 = (await reqJson(`/api/boards/${boardId}/cards`, 'POST', {
      title: 'Incoming bug report',
      column_id: triageCol.id,
      priority: 'high',
    }, ownerToken, 201)).json.card
    const c2 = (await reqJson(`/api/boards/${boardId}/cards`, 'POST', {
      title: 'Snooze me later',
      column_id: triageCol.id,
    }, ownerToken, 201)).json.card

    const { json: queue } = await reqJson('/api/triage')
    expect(queue.items.map((c: any) => c.id)).toContain(c1.id)

    // Cross-tenant isolation: Bob cannot triage Chris's card
    await reqJson(`/api/triage/${c1.id}/accept`, 'POST', { column_id: cols[1]!.id }, otherToken, 404)

    // Accept moves c1 to target column
    const { json: accepted } = await reqJson(`/api/triage/${c1.id}/accept`, 'POST', { column_id: cols[1]!.id })
    expect(accepted.ok).toBe(true)
    expect(accepted.card.column_id).toBe(cols[1]!.id)

    // Snooze hides c2 from active triage queue
    const tomorrow = new Date(Date.now() + 86400_000).toISOString()
    await reqJson(`/api/triage/${c2.id}/snooze`, 'POST', { until: tomorrow })
    const { json: afterSnooze } = await reqJson('/api/triage')
    expect(afterSnooze.items.map((c: any) => c.id)).not.toContain(c2.id)
  })

  it('manages Server Saved Views CRUD and isolates across tenants', async () => {
    const { json: created } = await reqJson('/api/views', 'POST', {
      name: 'Urgent Bugs',
      board_id: boardId,
      is_shared: true,
      filters: { priority: 'urgent', cardType: 'bug' },
      display: { sortBy: 'priority' },
    }, ownerToken, 201)
    expect(created.view.name).toBe('Urgent Bugs')
    expect(created.view.is_shared).toBe(true)

    const { json: listed } = await reqJson('/api/views')
    expect(listed.views.some((v: any) => v.id === created.view.id)).toBe(true)

    // Bob cannot view or mutate Chris's view
    await reqJson(`/api/views/${created.view.id}`, 'PATCH', { name: 'Hacked' }, otherToken, 404)
    await reqJson(`/api/views/${created.view.id}`, 'DELETE', undefined, otherToken, 404)

    const { json: updated } = await reqJson(`/api/views/${created.view.id}`, 'PATCH', { name: 'P0 Bugs', is_shared: false })
    expect(updated.view.name).toBe('P0 Bugs')
    expect(updated.view.is_shared).toBe(false)

    await reqJson(`/api/views/${created.view.id}`, 'DELETE')
    const { json: after } = await reqJson('/api/views')
    expect(after.views.some((v: any) => v.id === created.view.id)).toBe(false)
  })

  it('tracks Inbox state (read, snooze, archive, read-all) and enforces word-boundary @mentions', async () => {
    const wsId = (await reqJson('/api/workspace')).json.workspace.id
    const now = new Date().toISOString()
    // True mention vs substring false positive (@chris vs @christopher)
    await db.unsafe(
      'INSERT INTO activity_logs (workspace_id, board_id, actor_user_id, actor_name, action, summary, metadata_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [wsId, boardId, 2, 'Bob Other', 'comment.created', 'Hey @chris please review this PR', '{}', now, now],
    )
    await db.unsafe(
      'INSERT INTO activity_logs (workspace_id, board_id, actor_user_id, actor_name, action, summary, metadata_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [wsId, boardId, 2, 'Bob Other', 'comment.created', 'Ping @christopher about release', '{}', now, now],
    )

    const { json: inbox } = await reqJson('/api/inbox')
    expect(inbox.items.some((i: any) => i.summary.includes('@chris please'))).toBe(true)
    expect(inbox.items.some((i: any) => i.summary.includes('@christopher'))).toBe(false)

    const item = inbox.items.find((i: any) => i.summary.includes('@chris please'))!
    await reqJson(`/api/inbox/${item.id}/state`, 'POST', { read: true, archive: true })

    const { json: activeInbox } = await reqJson('/api/inbox')
    expect(activeInbox.items.some((i: any) => i.id === item.id)).toBe(false)

    const { json: withArchived } = await reqJson('/api/inbox?include_archived=1')
    const found = withArchived.items.find((i: any) => i.id === item.id)
    expect(found?.archived_at).toBeTruthy()

    // Restore + read-all
    await reqJson(`/api/inbox/${item.id}/state`, 'POST', { archive: false, read: false })
    const { json: readAll } = await reqJson('/api/inbox/read-all', 'POST', { ids: [item.id] })
    expect(readAll.ok).toBe(true)
    expect(readAll.marked).toBe(1)
  })

  it('supports Cycle rollover target, velocity, and insights endpoints', async () => {
    const planned = (await reqJson(`/api/boards/${boardId}/sprints`, 'POST', {
      name: 'Cycle 02',
      goal: 'Ship 1.0 RC',
      status: 'planned',
    }, ownerToken, 201)).json.sprint

    const openCard = (await reqJson(`/api/boards/${boardId}/cards`, 'POST', {
      title: 'Carryover item',
      column_id: cols[1]!.id,
      sprint_id: sprintId,
      story_points: 5,
    }, ownerToken, 201)).json.card

    const { json: insights } = await reqJson(`/api/sprints/${sprintId}/insights`)
    expect(insights.sprint_id).toBe(sprintId)
    expect(insights.total_cards).toBeGreaterThanOrEqual(1)

    await reqJson(`/api/sprints/${sprintId}/complete`, 'POST', { rollover_sprint_id: planned.id })
    const { json: refreshedCard } = await reqJson(`/api/cards/${openCard.id}`)
    expect(refreshedCard.card.sprint_id).toBe(planned.id)

    const { json: velocity } = await reqJson(`/api/boards/${boardId}/sprints/velocity`)
    expect(Array.isArray(velocity.cycles)).toBe(true)
    expect(velocity.cycles.length).toBeGreaterThanOrEqual(1)
  })

  it('neutralizes CSV DDE formulas on export and imports CSV/JSON cleanly', async () => {
    await reqJson(`/api/boards/${boardId}/cards`, 'POST', {
      title: '=CMD|\' /C calc\'!A0',
      column_id: cols[0]!.id,
      priority: 'high',
    }, ownerToken, 201)

    const csvRes = await reqRaw(`/api/boards/${boardId}/export?format=csv`)
    expect(csvRes.status).toBe(200)
    const csvText = await csvRes.text()
    expect(csvText).toContain("'=CMD")
    expect(csvText).not.toContain('"=CMD')

    const mdRes = await reqRaw(`/api/boards/${boardId}/export?format=md`)
    expect(mdRes.status).toBe(200)
    expect(await mdRes.text()).toContain('# ')

    const { json: imported } = await reqJson(`/api/boards/${boardId}/import`, 'POST', {
      issues: [
        { title: 'Imported from JSON', priority: 'urgent', card_type: 'bug', story_points: 3 },
      ],
    }, ownerToken, 201)
    expect(imported.imported).toBe(1)
  })

  it('enforces Outbound Webhook SSRF protections, one-time secrets, rotation, and 10-cap', async () => {
    // Reject IPv6-mapped hex SSRF and embedded credentials
    await reqJson('/api/webhooks', 'POST', { name: 'Bad v6', url: 'https://[::ffff:7f00:1]/hook' }, ownerToken, 422)
    await reqJson('/api/webhooks', 'POST', { name: 'Bad creds', url: 'https://user:pass@example.com/hook' }, ownerToken, 422)

    const { res: createRes, json: created } = await reqJson('/api/webhooks', 'POST', {
      name: 'CI Notifier',
      url: 'https://hooks.example.com/projectshq',
      events: ['card.created'],
    }, ownerToken, 201)
    expect(createRes.headers.get('cache-control')).toContain('no-store')
    expect(typeof created.webhook.secret).toBe('string')
    expect(created.webhook.secret.length).toBeGreaterThan(8)

    // GET never leaks secret
    const { json: listed } = await reqJson('/api/webhooks')
    expect(listed.webhooks[0].secret).toBeUndefined()

    // Rotate secret
    const { json: rotated } = await reqJson(`/api/webhooks/${created.webhook.id}`, 'PATCH', { rotate_secret: true })
    expect(rotated.webhook.secret).toBeTruthy()
    expect(rotated.webhook.secret).not.toBe(created.webhook.secret)

    // Cap at 10
    for (let i = 2; i <= 10; i++) {
      await reqJson('/api/webhooks', 'POST', { name: `Hook ${i}`, url: `https://hooks.example.com/h${i}` }, ownerToken, 201)
    }
    await reqJson('/api/webhooks', 'POST', { name: 'Hook 11', url: 'https://hooks.example.com/h11' }, ownerToken, 400)

    await reqJson(`/api/webhooks/${created.webhook.id}`, 'DELETE')
  })

  it('clones cards with checklists, updates profile & assignee sync, manages PATs, and guards team roles', async () => {
    const src = (await reqJson(`/api/boards/${boardId}/cards`, 'POST', {
      title: 'Template Issue',
      description: 'Original body',
      column_id: cols[0]!.id,
      priority: 'high',
      assignee_user_id: 1,
      assignee_name: 'Chris Owner',
    }, ownerToken, 201)).json.card
    await reqJson(`/api/cards/${src.id}/checklists`, 'POST', { title: 'Step 1' }, ownerToken, 201)

    const { json: cloned } = await reqJson(`/api/cards/${src.id}/clone`, 'POST', { include_checklists: true }, ownerToken, 201)
    expect(cloned.card.id).not.toBe(src.id)
    expect(cloned.card.card_key).not.toBe(src.card_key)
    expect(cloned.card.title).toContain('Template Issue')
    expect(cloned.checklists.length).toBe(1)

    // Profile validation & assignee sync
    await reqJson('/api/me/profile', 'PATCH', { github_login: 'bad--handle' }, ownerToken, 422)
    await reqJson('/api/me/profile', 'PATCH', { avatar: 'javascript:alert(1)' }, ownerToken, 422)
    const { json: prof } = await reqJson('/api/me/profile', 'PATCH', {
      name: 'Chris Breuer',
      github_login: '@chrisbbreuer',
      avatar: 'https://avatars.githubusercontent.com/u/1?v=4',
    })
    expect(prof.user.name).toBe('Chris Breuer')
    expect(prof.user.github_login).toBe('chrisbbreuer')
    const { json: syncedCard } = await reqJson(`/api/cards/${src.id}`)
    expect(syncedCard.card.assignee_name).toBe('Chris Breuer')

    // Self-service PAT lifecycle
    const { res: patRes, json: minted } = await reqJson('/api/me/tokens', 'POST', { name: 'RC Laptop', expires_in_days: 30 }, ownerToken, 201)
    expect(patRes.headers.get('cache-control')).toContain('no-store')
    const patToken = minted.token.access_token
    await reqJson('/api/workspace', 'GET', undefined, patToken, 200)
    const { json: tokensList } = await reqJson('/api/me/tokens')
    expect(tokensList.tokens.some((t: any) => t.id === minted.token.id)).toBe(true)
    await reqJson(`/api/me/tokens/${minted.token.id}`, 'DELETE')
    await reqJson('/api/workspace', 'GET', undefined, patToken, 401)

    // Team invitations + role management + non-admin permanent card delete guard
    const now = new Date().toISOString()
    await db.unsafe('INSERT INTO teams (id, uuid, name, member_count, status, created_at, updated_at) VALUES (10, ?, ?, 2, ?, ?, ?)', ['t-10', 'Core Team', 'active', now, now])
    await db.unsafe('INSERT INTO team_members (uuid, team_id, user_id, role, status, created_at, updated_at) VALUES (?, 10, 1, ?, ?, ?, ?)', ['tm-1', 'owner', 'active', now, now])
    await db.unsafe('INSERT INTO team_members (uuid, team_id, user_id, role, status, created_at, updated_at) VALUES (?, 10, 2, ?, ?, ?, ?)', ['tm-2', 'member', 'active', now, now])

    const teamHeader = { 'X-ProjectsHQ-Team': '10' }
    const { json: teamWs } = await reqJson('/api/workspace', 'GET', undefined, ownerToken, 200, teamHeader)
    const teamBoardId = teamWs.boards[0].id
    const teamBoard = (await reqJson(`/api/boards/${teamBoardId}`, 'GET', undefined, ownerToken, 200, teamHeader)).json
    const teamCard = teamBoard.cards[0]

    // Member cannot permanently delete card
    await reqJson(`/api/cards/${teamCard.id}`, 'DELETE', undefined, otherToken, 403, teamHeader)
    // Last owner cannot be demoted or removed
    await reqJson('/api/team/members/1', 'PATCH', { role: 'member' }, ownerToken, 409, teamHeader)
    await reqJson('/api/team/members/1', 'DELETE', undefined, ownerToken, 409, teamHeader)
    // Owner can invite, list, preview, accept, and guard against admin privilege escalation
    const { json: inv } = await reqJson('/api/team/invitations', 'POST', { email: 'newdev@rc.test', role: 'admin' }, ownerToken, 201, teamHeader)
    expect(inv.invite_url).toContain('/register?invite=')
    const { json: preview } = await reqJson(`/api/team/invitations/preview?token=${encodeURIComponent(inv.invite_token)}`, 'GET', undefined, '', 200)
    expect(preview.invitation.team_name).toBe('Core Team')
    expect(preview.invitation.role).toBe('admin')

    // Invited user accepts invitation cleanly
    await db.unsafe('INSERT INTO users (id, name, email, password, created_at, updated_at) VALUES (3, ?, ?, ?, ?, ?)', ['New Dev', 'newdev@rc.test', 'hash', now, now])
    const newDevToken = (await mintPersonalAccessTokenByEmail({ email: 'newdev@rc.test', name: 'newdev', scopes: ['*'] })).access_token
    const { json: acceptedInv } = await reqJson('/api/team/invitations/accept', 'POST', { token: inv.invite_token }, newDevToken, 200)
    expect(acceptedInv.ok).toBe(true)
    expect(acceptedInv.team_id).toBe(10)

    // Duplicate invite for already-active member returns 409
    await reqJson('/api/team/invitations', 'POST', { email: 'newdev@rc.test', role: 'member' }, ownerToken, 409, teamHeader)

    // Admin privilege escalation guard: admin (user 3) cannot promote self to owner or demote/remove owner (user 1)
    await reqJson('/api/team/members/3', 'PATCH', { role: 'owner' }, newDevToken, 403, teamHeader)
    await reqJson('/api/team/members/1', 'PATCH', { role: 'member' }, newDevToken, 403, teamHeader)
    await reqJson('/api/team/members/1', 'DELETE', undefined, newDevToken, 403, teamHeader)

    // Revoke a separate pending invite
    const { json: inv2 } = await reqJson('/api/team/invitations', 'POST', { email: 'temp@rc.test', role: 'member' }, ownerToken, 201, teamHeader)
    const { json: invList } = await reqJson('/api/team/invitations', 'GET', undefined, ownerToken, 200, teamHeader)
    expect(invList.invitations.some((i: any) => i.id === inv2.invitation.id)).toBe(true)
    await reqJson(`/api/team/invitations/${inv2.invitation.id}`, 'DELETE', undefined, ownerToken, 200, teamHeader)

    // Card relations cycle guard & 404 delete guard (on active team board)
    const teamColId = teamBoard.columns[0].id
    const cA = (await reqJson(`/api/boards/${teamBoardId}/cards`, 'POST', { title: 'Rel A', column_id: teamColId }, ownerToken, 201, teamHeader)).json.card
    const cB = (await reqJson(`/api/boards/${teamBoardId}/cards`, 'POST', { title: 'Rel B', column_id: teamColId }, ownerToken, 201, teamHeader)).json.card
    await reqJson(`/api/cards/${cA.id}/relations`, 'POST', { target_card_id: cB.id, relation_type: 'blocks' }, ownerToken, 201, teamHeader)
    await reqJson(`/api/cards/${cB.id}/relations`, 'POST', { target_card_id: cA.id, relation_type: 'blocks' }, ownerToken, 409, teamHeader)
    await reqJson(`/api/cards/${cA.id}/relations/999999`, 'DELETE', undefined, ownerToken, 404, teamHeader)

    // Workspace activity & analytics + post-rename /me/issues?tab=created
    await reqJson('/api/me/profile', 'PATCH', { name: 'Chris Renamed' }, ownerToken, 200, teamHeader)
    const { json: wsAct } = await reqJson('/api/workspace/activity?limit=10', 'GET', undefined, ownerToken, 200, teamHeader)
    expect(Array.isArray(wsAct.activities)).toBe(true)
    expect(wsAct.activities.length).toBeGreaterThanOrEqual(1)
    const { json: wsAnalytics } = await reqJson('/api/workspace/analytics', 'GET', undefined, ownerToken, 200, teamHeader)
    expect(wsAnalytics.total_cards).toBeGreaterThanOrEqual(2)
    const { json: createdTab } = await reqJson('/api/me/issues?tab=created', 'GET', undefined, ownerToken, 200, teamHeader)
    expect(createdTab.issues.some((c: any) => c.id === cA.id)).toBe(true)
  })

  it('streams SSE connected event and tells clients to load again after a restart', async () => {
    const controller = new AbortController()
    const res = await route.handleRequest(new Request(new URL('/api/events/stream?lastEventId=999999', origin), {
      headers: { authorization: `Bearer ${ownerToken}`, accept: 'text/event-stream' },
      signal: controller.signal,
    }))
    expect(res.status).toBe(200)
    const reader = res.body!.getReader()
    const decoder = new TextDecoder()
    let text = ''
    for (let i = 0; i < 3; i++) {
      const { value, done } = await reader.read()
      if (value)
        text += decoder.decode(value)
      if (done || text.includes('event: board.updated'))
        break
    }
    controller.abort()
    await reader.cancel().catch(() => {})
    expect(text).toContain('event: connected')
    expect(text).toContain('event: board.updated')
    expect(text).toMatch(/id: \d{16}\n/)
  })
})
