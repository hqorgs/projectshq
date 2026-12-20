import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { db } from '@stacksjs/database'
import { route } from '@stacksjs/router'
import { refreshDatabase } from '@stacksjs/testing/database'
import { mintPersonalAccessTokenByEmail } from '../../app/Commands/AuthToken'
import {
  cloneCard,
  completeSprint,
  createCard,
  createColumn,
  createMyToken,
  createSavedView,
  createSprint,
  createWorkspaceWebhook,
  deleteSavedView,
  deleteWorkspaceWebhook,
  exportBoardIssues,
  fetchBoard,
  fetchBoardVelocity,
  fetchCardActivityPage,
  fetchMyTokens,
  fetchSavedViews,
  fetchServerVersion,
  fetchSprintInsights,
  fetchTriage,
  fetchWorkspace,
  fetchWorkspaceWebhookDeliveries,
  fetchWorkspaceWebhooks,
  importBoardIssues,
  markAllInboxReadServer,
  revokeMyToken,
  searchWorkspaceCards,
  triageCardAction,
  updateInboxItemState,
  updateMyProfile,
  updateSavedView,
  type ProjectsProfile,
} from '../../resources/native/projectshq-client'
import '../../routes/api'
import '../../routes/hq'

const realFetch = globalThis.fetch
let profile: ProjectsProfile

describe('Layer 2: Native Client -> Real API Contract E2E', () => {
  beforeEach(async () => {
    await refreshDatabase()
    const now = new Date().toISOString()
    await db.unsafe('INSERT INTO users (id, name, email, password, created_at, updated_at) VALUES (1, ?, ?, ?, ?, ?)', ['Native Tester', 'native@rc.test', 'hash', now, now])
    const minted = await mintPersonalAccessTokenByEmail({ email: 'native@rc.test', name: 'native-e2e', scopes: ['*'] })
    profile = {
      id: 'local-rc',
      name: 'Local RC',
      url: 'http://localhost',
      token: minted.access_token,
      email: 'native@rc.test',
    }
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const req = input instanceof Request ? input : new Request(String(input), init)
      const url = new URL(req.url)
      const rewritten = new URL(url.pathname.replace(/^\/api/, '') + url.search, 'http://localhost')
      const headers = new Headers(req.headers)
      if (!headers.has('origin'))
        headers.set('origin', 'http://localhost')
      const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await req.text()
      return route.handleRequest(new Request(rewritten, { method: req.method, headers, body }))
    }) as typeof fetch
  })

  afterEach(() => {
    globalThis.fetch = realFetch
  })

  it('round-trips every Round 4/5 native client API method against real SQLite-backed routes', async () => {
    const ws = await fetchWorkspace(profile)
    expect(ws.boards.length).toBeGreaterThanOrEqual(1)
    const boardId = ws.boards[0]!.id

    const board = await fetchBoard(profile, boardId)
    expect(board.columns.length).toBe(5)
    expect(board.cards.length).toBeGreaterThanOrEqual(1)

    // Create + Clone + Activity Pagination
    const created = await createCard(profile, boardId, {
      title: 'Native Contract Issue',
      column_id: board.columns[0]!.id,
      priority: 'urgent',
    })
    expect(created.card.title).toBe('Native Contract Issue')

    const cloned = await cloneCard(profile, created.card.id, { include_checklists: true })
    expect(cloned.card.id).not.toBe(created.card.id)
    expect(cloned.card.card_key).not.toBe(created.card.card_key)

    const actPage = await fetchCardActivityPage(profile, created.card.id, { limit: 10 })
    expect(Array.isArray(actPage.activities)).toBe(true)

    // Multi-facet search
    const search = await searchWorkspaceCards(profile, 'Native Contract', { priority: 'urgent' })
    expect(search.results.some(c => c.id === created.card.id)).toBe(true)

    // Triage Queue
    const triageCol = await createColumn(profile, boardId, { name: 'Triage', color: '#f59e0b' })
    await db.unsafe('UPDATE board_columns SET state_category = ? WHERE id = ?', ['triage', triageCol.column.id])
    const incoming = await createCard(profile, boardId, { title: 'Native Triage Item', column_id: triageCol.column.id })
    const triageList = await fetchTriage(profile)
    expect(triageList.items.some(c => c.id === incoming.card.id)).toBe(true)
    const accepted = await triageCardAction(profile, incoming.card.id, 'accept', { column_id: board.columns[1]!.id })
    expect(accepted.ok).toBe(true)

    // Saved Views CRUD
    const sv = await createSavedView(profile, {
      name: 'Native High Priority',
      board_id: boardId,
      is_shared: true,
      filters: { priority: 'urgent' },
      display: { sortBy: 'priority' },
    })
    const views = await fetchSavedViews(profile)
    expect(views.views.some(v => v.id === sv.view.id)).toBe(true)
    const updatedSv = await updateSavedView(profile, sv.view.id, { name: 'Native P0' })
    expect(updatedSv.view.name).toBe('Native P0')
    await deleteSavedView(profile, sv.view.id)

    // Cycles velocity, insights, rollover
    const activeSprintId = board.sprints[0]!.id
    const planned = await createSprint(profile, boardId, { name: 'Cycle Next', status: 'planned' })
    const insights = await fetchSprintInsights(profile, activeSprintId)
    expect(insights.sprint_id).toBe(activeSprintId)
    await completeSprint(profile, activeSprintId, planned.sprint.id)
    const velocity = await fetchBoardVelocity(profile, boardId)
    expect(velocity.cycles.length).toBeGreaterThanOrEqual(1)

    // Profile update
    const prof = await updateMyProfile(profile, { name: 'Native Updated', github_login: 'native-dev' })
    expect(prof.user.name).toBe('Native Updated')
    expect(prof.user.github_login).toBe('native-dev')

    // Inbox state & read-all
    const wsId = ws.workspace.id
    const now = new Date().toISOString()
    const insertedAct = (await db.unsafe(
      'INSERT INTO activity_logs (workspace_id, board_id, actor_name, action, summary, metadata_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id',
      [wsId, boardId, 'Someone Else', 'comment.created', 'Ping @native', '{}', now, now],
    )) as unknown as Array<{ id: number }>
    const actId = insertedAct[0]!.id
    const st = await updateInboxItemState(profile, actId, { read: true, archive: false })
    expect(st.ok).toBe(true)
    const ra = await markAllInboxReadServer(profile, [actId])
    expect(ra.ok).toBe(true)

    // Webhooks CRUD + deliveries
    const hook = await createWorkspaceWebhook(profile, { name: 'Native Hook', url: 'https://hooks.example.com/native', events: ['card.created'] })
    expect(hook.webhook.secret).toBeTruthy()
    const hooks = await fetchWorkspaceWebhooks(profile)
    expect(hooks.webhooks.some(h => h.id === hook.webhook.id)).toBe(true)
    const dels = await fetchWorkspaceWebhookDeliveries(profile, hook.webhook.id)
    expect(Array.isArray(dels.deliveries)).toBe(true)
    await deleteWorkspaceWebhook(profile, hook.webhook.id)

    // Server version & PAT management
    const ver = await fetchServerVersion(profile)
    expect(ver.version).toBe('1.0.0')
    const pat = await createMyToken(profile, { name: 'Native Settings PAT', expires_in_days: 30 })
    expect(pat.token.access_token).toBeTruthy()
    const patList = await fetchMyTokens(profile)
    expect(patList.tokens.some(t => t.id === pat.token.id)).toBe(true)
    await revokeMyToken(profile, pat.token.id)

    // Export + Import
    const csv = await exportBoardIssues(profile, boardId, 'csv')
    expect(csv).toContain('Native Contract Issue')
    const imp = await importBoardIssues(profile, boardId, { issues: [{ title: 'Imported via Native Client', priority: 'medium' }] })
    expect(imp.imported).toBe(1)
  })
})
