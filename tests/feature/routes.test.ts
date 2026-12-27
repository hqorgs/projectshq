import { beforeEach, expect, it } from 'bun:test'
import { db } from '@stacksjs/database'
import { route } from '@stacksjs/router'
import { refreshDatabase } from '@stacksjs/testing/database'
import { mintPersonalAccessTokenByEmail } from '../../app/Commands/AuthToken'
import { loadBoardPages } from '../../resources/shared/board'

// Registered the way the app does it, `/api` prefix included, so files sharing a process agree on the paths.
await route.importRoutes()

let token = ''
let boardId = 0
let columnId = 0
let sprintId = 0
const origin = 'http://localhost'
async function request(path: string, method = 'GET', data?: unknown, bearer = token, status = 200) {
  const headers = new Headers({ 'accept': 'application/json', 'content-type': 'application/json', origin: new URL(origin).origin })
  if (bearer)
    headers.set('authorization', 'Bearer ' + bearer)
  const res = await route.handleRequest(new Request(new URL(path, origin), { method, headers, body: data ? JSON.stringify(data) : undefined }))
  const json = await res.json() as any
  expect(res.status, json.error || json.message || path).toBe(status)
  return json
}

beforeEach(async () => {
  await refreshDatabase()
  const email = 'routes@example.test'
  await db.unsafe('INSERT INTO users (id,name,email,password) VALUES (1,?,?,?)', ['Alex', email, 'unused'])
  token = (await mintPersonalAccessTokenByEmail({ email, name: 'test', scopes: ['*'] })).access_token
  const ws = await request('/api/workspace')
  boardId = ws.boards[0].id
  const data = await request('/api/boards/' + boardId)
  columnId = data.columns[0].id
  sprintId = data.sprints[0].id
})

it('requires a signed-in workspace', async () => {
  await request('/api/workspace', 'GET', undefined, '', 401)
})

it('creates distinct cards, accepts only this board’s columns and rejects stale edits', async () => {
  await request('/api/boards/' + boardId + '/cards', 'POST', { title: 'Local', post_to_github: 'false' }, token, 422)
  const cards = await Promise.all(['Alpha', 'Beta'].map(title => request('/api/boards/' + boardId + '/cards', 'POST', { title, column_id: columnId }, token, 201)))
  expect(cards.map(r => r.card.title)).toEqual(['Alpha', 'Beta'])
  expect(new Set(cards.map(r => r.card.card_key)).size).toBe(2)
  const address = '/api/cards/' + cards[0].card.id
  await request(address, 'PATCH', { title: 'No version' }, token, 422)
  await request(address, 'PATCH', { revision: 1, column_id: 9999 }, token, 422)
  await request(address, 'PATCH', { revision: 1, priority: 'urgent' })
  await request(address, 'PATCH', { revision: 1, title: 'late' }, token, 409)
})

it('preserves member identity and keeps reads free of board provisioning', async () => {
  const initial = await request('/api/team/boards?ensure=1')
  expect(initial.members[0].board).toBeNull()
  const provisioned = await request('/api/team/boards', 'POST', {})
  expect(provisioned.created).toEqual([1])
  expect((await request('/api/team/boards', 'POST', {})).existing).toEqual([1])
})

it('keeps comments and checklist counts on edits and moves', async () => {
  const card = (await request('/api/boards/' + boardId)).cards[0]
  const address = '/api/cards/' + card.id
  for (const type of ['comments', 'checklists']) {
    const items = await Promise.all(['One', 'Two'].map(name => request(address + '/' + type, 'POST', { title: name, body: name }, token, 201)))
    expect(items.map(({ comment, item }) => comment?.body ?? item.title)).toEqual(['One', 'Two'])
  }
  const updated = await request(address + '/move', 'POST', { column_id: columnId, position: 10, revision: card.revision })
  expect(updated.card.comment_count).toBe(2)
  expect(updated.card.checklist_total).toBe(2)
  const edited = await request(address, 'PATCH', { revision: updated.card.revision, story_points: 0 })
  expect(edited.card.comment_count).toBe(2)
  expect(edited.card.story_points).toBe(0)
  await request(address, 'PATCH', { revision: edited.card.revision, due_date: '2026-02-29' }, token, 422)
  await request(address, 'PATCH', { revision: edited.card.revision, labels: [null] }, token, 422)
  await request('/api/cards/bulk', 'POST', { ids: [card.id], sprint_id: 9999 }, token, 422)
  const bulk = await request('/api/cards/bulk', 'POST', { ids: [card.id, card.id], priority: 'low' })
  expect(bulk.changedIds).toEqual([card.id])
})

it('keeps one active sprint and records progress before rollover', async () => {
  const list = '/api/boards/' + boardId + '/sprints'
  await request(list, 'POST', { name: 'Parallel', status: 'active' }, token, 409)
  await request(list, 'POST', { name: 'Bad', start_date: '2026-08-08', end_date: '2026-08-01' }, token, 422)
  const planned = await request(list, 'POST', { name: 'Next' }, token, 201)
  const result = await request('/api/sprints/' + sprintId + '/complete', 'POST', {})
  expect(result.sprint.committed_cards).toBeGreaterThan(0)
  expect(result.sprint.carried_cards).toBeGreaterThan(0)
  expect(result.sprint.delivered_points + result.sprint.carried_points).toBe(result.sprint.committed_points)
  await request('/api/sprints/' + sprintId + '/start', 'POST', {}, token, 409)
  await request('/api/sprints/' + planned.sprint.id + '/start', 'POST', {})
})

it('requires confirmation and delivers scoped keys once, deduplicates deployments and revokes access', async () => {
  const cli = await request('/api/cli/connect', 'POST', { projectSlug: 'demo' }, '')
  const path = '/api/cli/connect/' + cli.code
  expect((await request(path + '/describe')).projectSlug).toBe('demo')
  await request(path + '/approve', 'POST', {}, token, 422)
  await request(path + '/approve', 'POST', { confirm: cli.confirmCode, workspaceId: -1 }, token, 409)
  await request(path + '/approve', 'POST', { confirm: cli.confirmCode })
  const polls = await Promise.all([1, 2].map(() => route.handleRequest(new Request(origin + path))))
  expect(polls.map(p => p.status).sort()).toEqual([200, 410])
  const keys = await polls.find(p => p.status === 200)!.json() as any
  expect(keys.status).toBe('approved')
  expect((await request(path, 'GET', undefined, '', 410)).status).toBe('consumed')
  const endpoint = '/api/v1/integrations/deployments'
  const data = { projectSlug: 'demo', deliveryId: 'one', environment: 'preview', status: 'live', branch: 'work/PHQ-1-and-PHQ-999' }
  await request(endpoint, 'POST', data, keys.readKey, 401)
  await request(endpoint, 'POST', { ...data, projectSlug: 'other' }, keys.key, 422)
  await request(endpoint, 'POST', { ...data, status: 'unknown' }, keys.key, 422)
  await request(endpoint, 'POST', { ...data, previewUrl: 'http://localhost/' }, keys.key, 422)
  const event = await request(endpoint, 'POST', data, keys.key, 201)
  expect(event.matchedIssueKeys).toEqual(['PHQ-1'])
  expect((await request(endpoint, 'POST', data, keys.key)).id).toBe(event.id)
  expect((await request('/api/v1/usage', 'GET', undefined, keys.readKey)).data[1].used).toBe(1)
  const card = (await request('/api/boards/' + boardId)).cards.find((c: any) => c.card_key === 'PHQ-1')
  expect((await request('/api/cards/' + card.id)).deployments[0].status).toBe('live')
  await request('/api/cli/credentials/demo', 'DELETE')
  await request('/api/v1/usage', 'GET', undefined, keys.readKey, 401)
})

it('dispatches signed original bytes only to the subscribed connection', async () => {
  const { createHmac } = await import('node:crypto')
  const secret = await connectedRepository()
  const body = JSON.stringify({ repository: { id: 90, full_name: 'org/test' } }, null, 2)
  for (const key of ['different', secret]) {
    const headers = {
      'content-type': 'application/json',
      'x-hub-signature-256': 'sha256=' + createHmac('sha256', key).update(body).digest('hex'),
      'x-github-event': 'ping',
    }
    const res = await route.handleRequest(new Request(origin + '/api/webhooks/github', { method: 'POST', body, headers }))
    expect(res.status).toBe(key === secret ? 200 : 401)
  }
})

it('handles a delivery again after it failed, but not after it worked', async () => {
  const { createHmac } = await import('node:crypto')
  const secret = await connectedRepository()
  const issue = { id: 5, number: 5, title: 'Retried', body: '', state: 'open', labels: [], html_url: 'https://github.com/org/test/issues/5', updated_at: '2026-01-01T00:00:00Z' }
  const body = JSON.stringify({ action: 'opened', repository: { id: 90, full_name: 'org/test' }, issue })
  const send = async () => {
    const res = await route.handleRequest(new Request(origin + '/api/webhooks/github', { method: 'POST', body, headers: {
      'content-type': 'application/json', 'x-github-event': 'issues', 'x-github-delivery': 'delivery-1',
      'x-hub-signature-256': 'sha256=' + createHmac('sha256', secret).update(body).digest('hex'),
    } }))
    return await res.json() as any
  }
  await db.unsafe("INSERT INTO github_webhook_deliveries (delivery_id, event_type, status, error, received_at) VALUES ('delivery-1', 'issues', 'error', 'Busy', '2026-01-01')")
  expect((await send()).handled).toBe(true)
  expect(await db.unsafe('SELECT status, error FROM github_webhook_deliveries')).toEqual([{ status: 'processed', error: null }])
  expect((await send()).duplicate).toBe(true)
})

it('round trips compact pages, totals and archived board statistics through HTTP', async () => {
  const before = await request('/api/workspace')
  const { board, columns } = await request('/api/boards', 'POST', { name: 'Long board', color: '#ddee22' }, token, 201)
  const body = 'Long description '.repeat(40)
  await db.unsafe(`WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM seq WHERE n < 502)
    INSERT INTO cards (board_id, column_id, card_key, title, description, assignee_user_id, position)
    SELECT ?, ?, 'EX-' || n, 'Example ' || n, ?, 1, n FROM seq`, [board.id, columns[0].id, body])
  await db.unsafe("UPDATE board_columns SET name = 'Delivered', slug = 'delivered' WHERE board_id = ? AND github_state_mapping = 'closed'", [board.id])
  await db.unsafe("UPDATE cards SET column_id = ?, github_url = 'https://github.com/example/test/issues/1' WHERE board_id = ? AND position = 1",
    [columns.find((col: any) => col.github_state_mapping === 'closed').id, board.id])
  let reads = 0
  const page = await loadBoardPages(board.id, (path) => {
    reads++
    return request(path)
  })
  expect(reads).toBe(3)
  expect(page.board.color).toBe('#ddee22')
  expect(page.cards.length).toBe(502)
  expect(page.cards[0].github_url).toEndWith('/issues/1')
  expect(page.cards[0].description.length).toBe(240)
  expect(page.cards[0].github_push_id).toBeUndefined()
  expect((await request('/api/cards/' + page.cards[0].id)).card.description).toBe(body)
  const member = (await request('/api/team/boards')).members[0]
  expect(member.open_count).toBeGreaterThanOrEqual(501)
  expect(member.done_count).toBeGreaterThanOrEqual(1)
  expect(member.cards.length).toBe(40)
  expect(member.nextOffset).toBe(40)
  const second = (await request('/api/team/boards?offset=40')).members[0]
  expect(second.cards[0].id).not.toBe(member.cards[0].id)
  await request('/api/cards/bulk', 'POST', { ids: page.cards.slice(0, 101).map((c: any) => c.id), archive: true }, token, 422)
  expect((await request('/api/workspace')).stats.totalCards).toBe(before.stats.totalCards + 502)
  await request('/api/boards/' + board.id, 'DELETE')
  expect((await request('/api/workspace')).stats).toEqual(before.stats)
})

it('answers an unchanged poll with an empty 304 and a changed one in full', async () => {
  const read = (tag = '') => route.handleRequest(new Request(new URL('/api/boards/' + boardId + '?compact=1&limit=250', origin), {
    headers: { accept: 'application/json', authorization: 'Bearer ' + token, ...(tag ? { 'if-none-match': tag } : {}) },
  }))
  const first = await read()
  const tag = first.headers.get('etag')!
  expect(tag).toStartWith('W/"')
  expect(first.headers.get('cache-control')).toBe('private, no-cache')
  const { total } = await first.json() as any
  const same = await read(tag)
  expect(same.status).toBe(304)
  expect(await same.text()).toBe('')
  await request('/api/boards/' + boardId + '/cards', 'POST', { title: 'New', column_id: columnId }, token, 201)
  const changed = await read(tag)
  expect(changed.status).toBe(200)
  expect((await changed.json() as any).total).toBe(total + 1)
  expect((await read('W/"x"')).status).toBe(200)
  const signedOut = await route.handleRequest(new Request(new URL('/api/boards/' + boardId, origin), { headers: { 'if-none-match': tag } }))
  expect(signedOut.status).toBe(401)
})

it('protects cookie approval, records denials and expires pending sessions', async () => {
  const cli = await request('/api/cli/connect', 'POST', { app: 'Builder' }, '')
  const path = '/api/cli/connect/' + cli.code
  const { allowedAppHosts } = await import('@stacksjs/security')
  const dashboard = 'https://' + [...allowedAppHosts()][0]
  const csrf = 'a'.repeat(64)
  for (const site of ['https://other.example.test', dashboard]) {
    const res = await route.handleRequest(new Request(dashboard + path + '/deny', {
      headers: { origin: site, cookie: 'auth-token=' + token + '; X-CSRF-Token=' + csrf, 'X-CSRF-Token': csrf, 'content-type': 'application/json' },
      method: 'POST', body: '{}',
    }))
    expect(res.status, await res.text()).toBe(site === dashboard ? 200 : 403)
  }
  expect((await request(path, 'GET', undefined, '', 410)).status).toBe('denied')
  const pending = await request('/api/cli/connect', 'POST', {}, '')
  await db.unsafe("UPDATE cli_connect_sessions SET expires_at = 0 WHERE status = 'pending'")
  expect((await request('/api/cli/connect/' + pending.code, 'GET', undefined, '', 410)).status).toBe('expired')
})

it('transfers a personal board only after preview and confirmation, then rechecks membership', async () => {
  const { board } = await request('/api/boards', 'POST', { name: 'Move only me' }, token, 201)
  await db.unsafe("INSERT INTO teams (id,name) VALUES (33, 'Shared')")
  await db.unsafe("INSERT INTO team_members (team_id,user_id,role) VALUES (33,1,'owner')")
  const preview = await request('/api/workspace/transfer')
  expect(preview.boards.find((b: any) => b.id === board.id).eligible).toBe(true)
  const move = { teamId: preview.teamId, boardId: board.id }
  await request('/api/workspace/transfer', 'POST', move, token, 409)
  await request('/api/workspace/transfer', 'POST', { ...move, confirm: true })
  expect((await request('/api/boards/' + board.id)).board.workspace_id).not.toBe(board.workspace_id)
  await db.unsafe("UPDATE team_members SET role = 'member' WHERE team_id = 33")
  await request('/api/github/settings', 'PATCH', {}, token, 403)
  await request('/api/boards/' + board.id, 'PATCH', { github_repo_full_name: 'org/team' }, token, 403)
  await db.unsafe('DELETE FROM team_members WHERE team_id = 33')
  await request('/api/boards/' + board.id, 'GET', undefined, token, 404)
})

it('merges independent GitHub settings without reverting the other change', async () => {
  await connectedRepository()
  await Promise.all([
    request('/api/github/settings', 'PATCH', { auto_sync_enabled: false }),
    request('/api/github/settings', 'PATCH', { sync_interval_minutes: 17 }),
  ])
  expect(await request('/api/github/status')).toMatchObject({ auto_sync_enabled: false, sync_interval_minutes: 17, webhook_configured: true })
})

it('meters usage by workspace and UTC month with explicit limits', async () => {
  const { code, confirmCode } = await request('/api/cli/connect', 'POST', { projectSlug: 'usage' }, '')
  const path = '/api/cli/connect/' + code
  await request(path + '/approve', 'POST', { confirm: confirmCode })
  const keys = await request(path, 'GET', undefined, '')
  const original = process.env.PROJECTSHQ_BOARD_LIMIT
  try {
    process.env.PROJECTSHQ_BOARD_LIMIT = '1'
    const usage = () => request('/api/v1/usage', 'GET', undefined, keys.readKey)
    expect((await usage()).data[0].state).toBe('limit_reached')
    await request('/api/v1/integrations/deployments', 'POST', {
      projectSlug: 'usage', status: 'live', environment: 'preview', deliveryId: 'last-month',
    }, keys.key, 201)
    await db.unsafe("UPDATE deployment_card_events SET synced_at = '2000-01-01T00:00:00.000Z'")
    await db.unsafe('UPDATE boards SET is_archived = 1 WHERE workspace_id = (SELECT id FROM workspaces WHERE team_id IS NULL AND owner_id = 1)')
    const empty = await usage()
    expect(empty.data[0]).toMatchObject({ state: 'ok', used: 0, limit: 1 })
    expect(empty.data[1].used).toBe(0)
  }
  finally {
    if (original === undefined)
      delete process.env.PROJECTSHQ_BOARD_LIMIT
    else
      process.env.PROJECTSHQ_BOARD_LIMIT = original
  }
})

async function connectedRepository() {
  const { encryptSecret } = await import('../../app/Support/crypto')
  const ws = await request('/api/workspace')
  const secret = 'local-fixture'
  await db.unsafe("INSERT INTO github_connections (workspace_id,user_id,account_login,access_token,webhook_secret) VALUES (?,1,'org','unused',?)", [ws.workspace.id, encryptSecret(secret)])
  await db.unsafe("INSERT INTO github_repos (connection_id,github_repo_id,full_name,owner,name,sync_enabled) VALUES (1,'90','org/test','org','test',1)")
  return secret
}

it('blocks transfer while a published card is awaiting a GitHub issue number', async () => {
  const { board } = await request('/api/boards', 'POST', { name: 'Private launches' }, token, 201)
  const { card } = await request('/api/boards/' + board.id + '/cards', 'POST', { title: 'Draft' }, token, 201)
  await db.unsafe("UPDATE cards SET github_workspace_id = ?, github_repo_id = '12', github_push_id = 'pending' WHERE id = ?", [board.workspace_id, card.id])
  await db.unsafe("INSERT INTO teams (id,name) VALUES (33, 'Shared')")
  await db.unsafe("INSERT INTO team_members (team_id,user_id,role) VALUES (33,1,'owner')")
  const preview = await request('/api/workspace/transfer')
  expect(preview.boards.find((item: any) => item.id === board.id).eligible).toBe(false)
  await request('/api/workspace/transfer', 'POST', { teamId: 33, boardId: board.id, confirm: true }, token, 409)
})

it('refetches filtered pull requests after a settings change during an issue poll', async () => {
  const { syncSingleRepo } = await import('../../app/Services/GitHub/sync')
  await connectedRepository()
  const pr = { id: 90, number: 5, title: 'Pull request', state: 'open', pull_request: {}, updated_at: '2026-12-01T12:00:00Z' }
  const page = () => Response.json([pr], { headers: { etag: 'unchanged' } })
  await syncSingleRepo(1, 1, { fetcher: async () => {
    await request('/api/github/settings', 'PATCH', { sync_prs: true })
    return page()
  } })
  const result = await syncSingleRepo(1, 1, { fetcher: async (_url, init) =>
    new Headers(init?.headers).has('if-none-match') ? new Response(null, { status: 304 }) : page() })
  expect(result.created).toBe(1)
  await request('/api/github/settings', 'PATCH', { sync_prs: false })
  expect(await db.unsafe('SELECT etag FROM github_repos')).toEqual([{ etag: null }])
})

it('rejects unknown card types and stale publication requests before contacting GitHub', async () => {
  const path = '/api/boards/' + boardId + '/cards'
  await request(path, 'POST', { title: 'Cleanup', card_type: 'chore' }, token, 422)
  const { card } = await request(path, 'POST', { title: 'Launch', card_type: 'epic' }, token, 201)
  expect(card.card_type).toBe('epic')
  const link = '/api/cards/' + card.id
  await request(link, 'PATCH', { revision: 1, skip_github_push: 'true' }, token, 422)
  await request(link, 'PATCH', { revision: 1, description: 'Private', skip_github_push: true })
  await request(link + '/push-github', 'POST', { revision: 1 }, token, 409)
})

it('keeps a repeated move on the same card from changing its lane order twice', async () => {
  const { cards, columns } = await request('/api/boards/' + boardId)
  const url = '/api/cards/' + cards[0].id + '/move'
  const move = { revision: cards[0].revision, column_id: columns[1].id, position: 0 }
  await request(url, 'POST', move)
  await request(url, 'POST', move, token, 409)
  const lane = (await request('/api/boards/' + boardId)).cards.filter((card: any) => card.column_id === move.column_id)
  expect(lane[0].id).toBe(cards[0].id)
  expect(lane.map((card: any) => card.position)).toEqual(lane.map((_: any, index: number) => index))
})

it('selects an active team, isolates its projects and rejects stale membership', async () => {
  for (const id of [41, 42]) {
    await db.unsafe("INSERT INTO teams (id, name) VALUES (?, 'Studio')", [id])
    await db.unsafe("INSERT INTO team_members (team_id, user_id, role) VALUES (?, 1, 'owner')", [id])
  }
  function scoped(id: number, path = '/api/workspace', name?: string) {
    const headers = { 'authorization': 'Bearer ' + token, 'x-projectshq-team': String(id), 'content-type': 'application/json' }
    return route.handleRequest(new Request(origin + path, { headers, method: name ? 'POST' : 'GET', body: name ? JSON.stringify({ name }) : undefined }))
  }
  const first = await (await scoped(41)).json() as any
  const second = await (await scoped(42)).json() as any
  expect(second.team.id).toBe(42)
  expect(second.teams.map(t => t.current)).toEqual([false, true])
  expect((await scoped(42, '/api/boards/' + first.boards[0].id)).status).toBe(404)
  expect((await scoped(42, '/api/boards', 'Website')).status).toBe(201)
  const updated = await (await scoped(42)).json() as any
  expect(updated.boards.map(b => b.name)).toEqual(['Product Roadmap', 'Website'])
  expect((await scoped(888, '/api/boards', 'Forbidden')).ok).toBe(false)
  await db.unsafe('DELETE FROM team_members WHERE team_id = 42')
  expect((await scoped(42, '/api/boards', 'Stale')).ok).toBe(false)
  expect(await db.unsafe("SELECT id FROM boards WHERE name IN ('Forbidden', 'Stale')")).toHaveLength(0)
})
