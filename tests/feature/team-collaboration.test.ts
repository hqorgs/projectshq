import { beforeEach, describe, expect, it } from 'bun:test'
import { db } from '@stacksjs/database'
import { route } from '@stacksjs/router'
import { refreshDatabase } from '@stacksjs/testing/database'
import { mintPersonalAccessTokenByEmail } from '../../app/Commands/AuthToken'
import { registerStreamCloser } from '../../app/Support/events'

await route.importRoutes()

const origin = 'http://localhost'
let chrisToken = ''
let glennToken = ''

async function req(
  path: string,
  method = 'GET',
  body?: unknown,
  token = chrisToken,
  expectedStatus = 200,
  extraHeaders: Record<string, string> = {},
) {
  const headers = new Headers({
    accept: 'application/json',
    origin,
    ...extraHeaders,
  })
  if (body !== undefined)
    headers.set('content-type', 'application/json')
  if (token)
    headers.set('authorization', `Bearer ${token}`)
  const res = await route.handleRequest(new Request(new URL(path, origin), {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  }))
  const json = await res.json() as any
  expect(res.status, `${method} ${path}: ${json?.error || json?.message || ''}`).toBe(expectedStatus)
  return { res, json }
}

describe('Daily team collaboration: workspaces, ownership, ACLs, and optimistic locking', () => {
  beforeEach(async () => {
    await refreshDatabase()
    const now = new Date().toISOString()
    await db.unsafe(
      'INSERT INTO users (id, name, email, password, created_at, updated_at) VALUES (1, ?, ?, ?, ?, ?), (2, ?, ?, ?, ?, ?)',
      ['Chris Breuer', 'chris@stacksjs.com', 'hash', now, now, 'Glenn Torregosa', 'glenn@stacksjs.com', 'hash', now, now],
    )
    chrisToken = (await mintPersonalAccessTokenByEmail({ email: 'chris@stacksjs.com', name: 'chris', scopes: ['*'] })).access_token
    glennToken = (await mintPersonalAccessTokenByEmail({ email: 'glenn@stacksjs.com', name: 'glenn', scopes: ['*'] })).access_token
  })

  it('creates a team workspace, invites and onboards a member, transfers a personal board, and enforces role ACLs', async () => {
    // 1. Chris creates a personal board first
    await req('/api/workspace', 'GET', undefined, chrisToken, 200)
    const { json: personalBoard } = await req('/api/boards', 'POST', { name: 'Ecosystem Tasks' }, chrisToken, 201)
    await req(`/api/boards/${personalBoard.board.id}/cards`, 'POST', { title: 'Ship ProjectsHQ RC1' }, chrisToken, 201)

    // 2. Chris creates a shared team workspace via POST /api/teams
    await req('/api/teams', 'POST', { name: '' }, chrisToken, 422)
    await req('/api/teams', 'POST', { name: '<script>bad</script>' }, chrisToken, 422)
    const { res: teamRes, json: createdTeam } = await req(
      '/api/teams',
      'POST',
      { name: 'HQ Core', description: 'Shared Glenn + Chris task workspace' },
      chrisToken,
      201,
    )
    expect(createdTeam.team).toMatchObject({ name: 'HQ Core', role: 'owner', memberCount: 1 })
    expect(createdTeam.workspace.team_id).toBe(createdTeam.team.id)
    expect(teamRes.headers.get('set-cookie')).toContain(`active_team=${createdTeam.team.id}`)
    const teamHeader = { 'x-projectshq-team': String(createdTeam.team.id) }

    // 3. Chris transfers his personal board into the shared team workspace
    const { json: transferPreview } = await req('/api/workspace/transfer', 'GET', undefined, chrisToken, 200, teamHeader)
    expect(transferPreview.teamId).toBe(createdTeam.team.id)
    expect(transferPreview.boards.some((b: any) => b.id === personalBoard.board.id && b.eligible)).toBe(true)
    await req('/api/workspace/transfer', 'POST', { teamId: createdTeam.team.id, boardId: personalBoard.board.id, confirm: true }, chrisToken, 200, teamHeader)

    // 4. Chris invites Glenn as a member; Glenn previews and accepts
    const { json: invited } = await req(
      '/api/team/invitations',
      'POST',
      { email: '  GLENN@stacksjs.com ', role: 'member' },
      chrisToken,
      201,
      teamHeader,
    )
    expect(invited.invitation.email).toBe('glenn@stacksjs.com')
    const { json: preview } = await req(`/api/team/invitations/preview?token=${invited.invite_token}`, 'GET', undefined, '', 200)
    expect(preview.invitation.team_name).toBe('HQ Core')

    const { json: accepted } = await req('/api/team/invitations/accept', 'POST', { token: invited.invite_token }, glennToken, 200)
    expect(accepted).toMatchObject({ ok: true, team_id: createdTeam.team.id, role: 'member' })

    // 5. Glenn sees the transferred board and can collaborate on cards & comments, but CANNOT run admin actions
    const { json: glennBoard } = await req(`/api/boards/${personalBoard.board.id}`, 'GET', undefined, glennToken, 200, teamHeader)
    expect(glennBoard.board.name).toBe('Ecosystem Tasks')
    expect(glennBoard.cards.length).toBe(1)
    const card = glennBoard.cards[0]

    // Member cannot edit workspace settings, link GitHub repos, create webhooks, invite members, or delete boards/cards
    await req('/api/workspace', 'PATCH', { name: 'Renamed by member' }, glennToken, 403, teamHeader)
    await req(`/api/boards/${personalBoard.board.id}`, 'PATCH', { github_repo_full_name: 'hqorgs/projectshq' }, glennToken, 403, teamHeader)
    await req(`/api/boards/${personalBoard.board.id}`, 'DELETE', undefined, glennToken, 403, teamHeader)
    await req(`/api/cards/${card.id}`, 'DELETE', undefined, glennToken, 403, teamHeader)
    await req('/api/webhooks', 'POST', { name: 'Unauthorized Hook', url: 'https://hooks.example.com/nope' }, glennToken, 403, teamHeader)
    await req('/api/team/invitations', 'POST', { email: 'third@stacksjs.com', role: 'member' }, glennToken, 403, teamHeader)
    await req('/api/github/connect', 'POST', { access_token: 'ghp_test' }, glennToken, 403, teamHeader)

    // Chris comments on card; Glenn cannot edit or delete Chris's comment as a member
    const { json: chrisComment } = await req(`/api/cards/${card.id}/comments`, 'POST', { body: 'Initial spec' }, chrisToken, 201, teamHeader)
    await req(`/api/comments/${chrisComment.comment.id}`, 'PATCH', { body: 'Hijacked' }, glennToken, 403, teamHeader)
    await req(`/api/comments/${chrisComment.comment.id}`, 'DELETE', undefined, glennToken, 403, teamHeader)

    // 6. Chris promotes Glenn to admin -> Glenn can now manage workspace & edit Chris's comment, but cannot demote last owner
    await req('/api/team/members/2', 'PATCH', { role: 'admin' }, chrisToken, 200, teamHeader)
    await req('/api/team/members/1', 'PATCH', { role: 'member' }, glennToken, 403, teamHeader)
    await req('/api/team/members/1', 'PATCH', { role: 'member' }, chrisToken, 409, teamHeader)
    await req('/api/team/members/1', 'DELETE', undefined, chrisToken, 409, teamHeader)
    await req('/api/workspace', 'PATCH', { name: 'HQ Core Engineering' }, glennToken, 200, teamHeader)

    // 7. Removing Glenn immediately revokes access and closes his active SSE stream
    const closed: string[] = []
    const unregister = registerStreamCloser(() => closed.push('glenn-stream'), createdTeam.workspace.id, 2)
    try {
      await req('/api/team/members/2', 'DELETE', undefined, chrisToken, 200, teamHeader)
      expect(closed).toEqual(['glenn-stream'])
    }
    finally {
      unregister()
    }

    // With explicit team header: 401 (removed from team); without header: 404 (cannot see team board)
    await req(`/api/boards/${personalBoard.board.id}`, 'GET', undefined, glennToken, 401, teamHeader)
    await req(`/api/boards/${personalBoard.board.id}`, 'GET', undefined, glennToken, 404)
  })

  it('enforces 409 optimistic locking across boards, cards, sprints, and comments', async () => {
    const { json: ws } = await req('/api/workspace', 'GET', undefined, chrisToken, 200)
    const boardId = ws.boards[0].id
    const { json: boardData } = await req(`/api/boards/${boardId}`, 'GET', undefined, chrisToken, 200)
    const board = boardData.board
    const cols = boardData.columns
    const card = boardData.cards[0]

    // Board optimistic locking (expected_updated_at)
    const { json: boardUpdated } = await req(`/api/boards/${boardId}`, 'PATCH', {
      name: 'Roadmap v2',
      expected_updated_at: board.updated_at,
    }, chrisToken, 200)
    expect(boardUpdated.board.name).toBe('Roadmap v2')
    await req(`/api/boards/${boardId}`, 'PATCH', {
      name: 'Stale overwrite',
      expected_updated_at: '2020-01-01T00:00:00.000Z',
    }, chrisToken, 409)

    // Card edit, move, and archive optimistic locking (revision)
    const { json: cardUpdated } = await req(`/api/cards/${card.id}`, 'PATCH', {
      revision: card.revision,
      title: 'Updated title',
    }, chrisToken, 200)
    await req(`/api/cards/${card.id}`, 'PATCH', { revision: card.revision, title: 'Stale edit' }, chrisToken, 409)
    await req(`/api/cards/${card.id}/move`, 'POST', { revision: card.revision, column_id: cols[2].id, position: 0 }, chrisToken, 409)
    await req(`/api/cards/${card.id}/archive`, 'POST', { revision: card.revision, archive: true }, chrisToken, 409)
    const { json: archived } = await req(`/api/cards/${card.id}/archive`, 'POST', { revision: cardUpdated.card.revision, archive: true }, chrisToken, 200)
    expect(archived.card.is_archived).toBe(true)

    // Sprint optimistic locking (expected_updated_at)
    const { json: planned } = await req(`/api/boards/${boardId}/sprints`, 'POST', { name: 'Cycle 02' }, chrisToken, 201)
    const { json: sprintUpdated } = await req(`/api/sprints/${planned.sprint.id}`, 'PATCH', {
      name: 'Cycle 02 Updated',
      expected_updated_at: planned.sprint.updated_at,
    }, chrisToken, 200)
    expect(sprintUpdated.sprint.name).toBe('Cycle 02 Updated')
    await req(`/api/sprints/${planned.sprint.id}`, 'PATCH', {
      name: 'Stale Sprint',
      expected_updated_at: '2020-01-01T00:00:00.000Z',
    }, chrisToken, 409)

    // Comment optimistic locking (expected_updated_at)
    const card2 = boardData.cards[1]
    const { json: createdComment } = await req(`/api/cards/${card2.id}/comments`, 'POST', { body: 'First version' }, chrisToken, 201)
    const { json: updatedComment } = await req(`/api/comments/${createdComment.comment.id}`, 'PATCH', {
      body: 'Second version',
      expected_updated_at: createdComment.comment.updated_at,
    }, chrisToken, 200)
    expect(updatedComment.comment.body).toBe('Second version')
    await req(`/api/comments/${createdComment.comment.id}`, 'PATCH', {
      body: 'Stale version',
      expected_updated_at: '2020-01-01T00:00:00.000Z',
    }, chrisToken, 409)
  })

  it('prevents admin privileges in one team from leaking into another team via X-ProjectsHQ-Team', async () => {
    // Team A: Chris is owner, Glenn is member
    const { json: teamA } = await req('/api/teams', 'POST', { name: 'Team Alpha' }, chrisToken, 201)
    const teamAHeader = { 'x-projectshq-team': String(teamA.team.id) }
    const { json: invA } = await req('/api/team/invitations', 'POST', { email: 'glenn@stacksjs.com', role: 'member' }, chrisToken, 201, teamAHeader)
    await req('/api/team/invitations/accept', 'POST', { token: invA.invite_token }, glennToken, 200)

    // Team B: Glenn is owner
    const { json: teamB } = await req('/api/teams', 'POST', { name: 'Team Beta' }, glennToken, 201)
    const teamBHeader = { 'x-projectshq-team': String(teamB.team.id) }

    // Glenn can update Team B workspace when scoped to Team B, but NOT Team A when scoped to Team A
    await req('/api/workspace', 'PATCH', { name: 'Beta HQ' }, glennToken, 200, teamBHeader)
    await req('/api/workspace', 'PATCH', { name: 'Alpha Hacked' }, glennToken, 403, teamAHeader)
    await req('/api/github/settings', 'PATCH', { auto_sync_enabled: false }, glennToken, 403, teamAHeader)
  })
})
