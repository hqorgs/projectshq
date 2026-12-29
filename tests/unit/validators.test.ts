import { beforeEach, describe, expect, it } from 'bun:test'
import { db } from '@stacksjs/database'
import { route } from '@stacksjs/router'
import { refreshDatabase } from '@stacksjs/testing/database'
import { mintPersonalAccessTokenByEmail } from '../../app/Commands/AuthToken'
import { checkInput } from '../../app/Support/action-input'

await route.importRoutes()

const origin = 'http://localhost'

describe('Stacks built-in and ProjectsHQ custom validators', () => {
  it('validates and normalizes ContactEmail, TeamRole, GithubHandle, and CardType', async () => {
    const ok = await checkInput<{
      email: string
      role: string
      github_login: string
      card_type: string
    }>(
      { email: '  Glenn@HQOrgs.com ', role: 'ADMIN', github_login: ' @chrisbbreuer ', card_type: 'feature' },
      { email: 'ContactEmail', role: 'TeamRole', github_login: 'GithubHandle', card_type: 'CardType' },
    )
    expect(ok).toEqual({
      ok: true,
      value: expect.objectContaining({
        email: 'glenn@hqorgs.com',
        role: 'admin',
        github_login: 'chrisbbreuer',
        card_type: 'feature',
      }),
    })

    expect((await checkInput({ email: 'not-an-email' }, { email: 'ContactEmail' })).ok).toBe(false)
    expect((await checkInput({ email: `${'a'.repeat(250)}@x.com` }, { email: 'ContactEmail' })).ok).toBe(false)
    expect((await checkInput({ role: 'superadmin' }, { role: 'TeamRole' })).ok).toBe(false)
    expect((await checkInput({ github_login: 'bad_underscore' }, { github_login: 'GithubHandle' })).ok).toBe(false)
    expect((await checkInput({ github_login: 'bad--hyphen' }, { github_login: 'GithubHandle' })).ok).toBe(false)
    expect((await checkInput({ github_login: '-leading' }, { github_login: 'GithubHandle' })).ok).toBe(false)
    expect((await checkInput({ card_type: 'story' }, { card_type: 'CardType' })).ok).toBe(false)
  })

  it('validates SafeUrl, IsoDate, HexColor:6, Slug, and Uuid through Stacks built-ins', async () => {
    const ok = await checkInput<{
      url: string
      avatar: string
      date: string
      color: string
      slug: string
      uuid: string
    }>(
      {
        url: ' https://hooks.example.com/projectshq ',
        avatar: 'https://avatars.githubusercontent.com/u/1',
        date: '2026-04-15',
        color: '#2563EB',
        slug: ' Stacks-HQ ',
        uuid: '550e8400-e29b-41d4-a716-446655440000',
      },
      {
        url: 'SafeUrl:https,public',
        avatar: 'SafeUrl:https',
        date: 'IsoDate',
        color: 'HexColor:6',
        slug: 'Slug',
        uuid: 'Uuid:4',
      },
    )
    expect(ok.ok).toBe(true)
    if (ok.ok) {
      expect(ok.value.color).toBe('#2563eb')
      expect(ok.value.slug).toBe('stacks-hq')
    }

    expect((await checkInput({ url: 'http://hooks.example.com' }, { url: 'SafeUrl:https,public' })).ok).toBe(false)
    expect((await checkInput({ url: 'https://localhost/hook' }, { url: 'SafeUrl:https,public' })).ok).toBe(false)
    expect((await checkInput({ url: 'https://127.0.0.1/hook' }, { url: 'SafeUrl:https,public' })).ok).toBe(false)
    expect((await checkInput({ url: 'https://169.254.169.254/latest' }, { url: 'SafeUrl:https,public' })).ok).toBe(false)
    for (const ssrfUrl of [
      'https://user:pass@hooks.example.com/hook',
      'https://[::127.0.0.1]/hook',
      'https://[::7f00:1]/hook',
      'https://[2002:7f00:1::]/hook',
      'https://[2001:0:4136:e378::1]/hook',
      'https://[64:ff9b::127.0.0.1]/hook',
      'https://[fec0::1]/hook',
    ]) {
      expect((await checkInput({ url: ssrfUrl }, { url: 'SafeUrl:https,public' })).ok, ssrfUrl).toBe(false)
    }
    expect((await checkInput({ avatar: 'javascript:alert(1)' }, { avatar: 'SafeUrl:https' })).ok).toBe(false)
    expect((await checkInput({ avatar: 'https://user:pass@avatars.githubusercontent.com/u/1' }, { avatar: 'SafeUrl:https' })).ok).toBe(false)
    expect((await checkInput({ date: '2026-02-29' }, { date: 'IsoDate' })).ok).toBe(false)
    expect((await checkInput({ date: '2026-04-31' }, { date: 'IsoDate' })).ok).toBe(false)
    expect((await checkInput({ color: '#fff' }, { color: 'HexColor:6' })).ok).toBe(false)
    expect((await checkInput({ color: 'blue' }, { color: 'HexColor:6' })).ok).toBe(false)
  })
})

describe('Action validation and static SQL hardening', () => {
  let token = ''
  let boardId = 0
  let sprintId = 0

  async function req(path: string, method: string, body: unknown, expectedStatus: number) {
    const res = await route.handleRequest(new Request(new URL(path, origin), {
      method,
      headers: {
        'accept': 'application/json',
        'content-type': 'application/json',
        origin,
        'authorization': `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    }))
    const json = await res.json() as any
    expect(res.status, `${method} ${path}: ${json?.error || ''}`).toBe(expectedStatus)
    return json
  }

  beforeEach(async () => {
    await refreshDatabase()
    const now = new Date().toISOString()
    await db.unsafe('INSERT INTO users (id, name, email, password, created_at, updated_at) VALUES (1, ?, ?, ?, ?, ?)', ['Glenn', 'glenn@val.test', 'hash', now, now])
    token = (await mintPersonalAccessTokenByEmail({ email: 'glenn@val.test', name: 'test', scopes: ['*'] })).access_token
    const ws = await req('/api/workspace', 'GET', undefined, 200).catch(async () => {
      const r = await route.handleRequest(new Request(`${origin}/api/workspace`, { headers: { accept: 'application/json', authorization: `Bearer ${token}` } }))
      return await r.json() as any
    })
    boardId = ws.boards[0].id
    const bRes = await route.handleRequest(new Request(`${origin}/api/boards/${boardId}`, { headers: { accept: 'application/json', authorization: `Bearer ${token}` } }))
    const bJson = await bRes.json() as any
    sprintId = bJson.sprints[0].id
  })

  it('preserves omitted profile fields and clears nulled fields with static SQL', async () => {
    const first = await req('/api/me/profile', 'PATCH', {
      name: 'Glenn Torregosa',
      github_login: '@glennmichael123',
      avatar: 'https://avatars.githubusercontent.com/u/42',
    }, 200)
    expect(first.user).toMatchObject({
      name: 'Glenn Torregosa',
      github_login: 'glennmichael123',
      avatar: 'https://avatars.githubusercontent.com/u/42',
    })

    // Updating only name keeps github_login and avatar intact
    const second = await req('/api/me/profile', 'PATCH', { name: 'Glenn T.' }, 200)
    expect(second.user).toMatchObject({
      name: 'Glenn T.',
      github_login: 'glennmichael123',
      avatar: 'https://avatars.githubusercontent.com/u/42',
    })

    // Explicitly clearing github_login sets it to null without touching avatar
    const third = await req('/api/me/profile', 'PATCH', { github_login: '' }, 200)
    expect(third.user).toMatchObject({
      name: 'Glenn T.',
      github_login: null,
      avatar: 'https://avatars.githubusercontent.com/u/42',
    })

    // Invalid github_login and http avatar return 422
    await req('/api/me/profile', 'PATCH', { github_login: 'has_underscore' }, 422)
    await req('/api/me/profile', 'PATCH', { avatar: 'http://insecure.example.com/a.png' }, 422)
  })

  it('rejects invalid ISO dates, card types, and label colors on cards and sprints', async () => {
    await req(`/api/boards/${boardId}/cards`, 'POST', { title: 'Bad type', card_type: 'story' }, 422)
    await req(`/api/boards/${boardId}/cards`, 'POST', { title: 'Bad date', due_date: '2026-02-29' }, 422)
    await req(`/api/boards/${boardId}/cards`, 'POST', { title: 'Short hex', labels: [{ name: 'ui', color: '#abc' }] }, 422)

    const created = await req(`/api/boards/${boardId}/cards`, 'POST', {
      title: 'Valid card',
      card_type: 'bug',
      due_date: '2026-05-01',
      labels: [{ name: 'UI', color: '#2563EB' }],
    }, 201)
    expect(created.card.due_date).toBe('2026-05-01')
    expect(created.card.labels).toEqual([{ name: 'UI', color: '#2563eb' }])

    const planned = await req(`/api/boards/${boardId}/sprints`, 'POST', {
      name: 'Cycle 02',
      start_date: '2026-06-01',
      end_date: '2026-06-14',
    }, 201)
    await req(`/api/sprints/${planned.sprint.id}`, 'PATCH', { start_date: '2026-02-30' }, 422)
    await req(`/api/sprints/${planned.sprint.id}`, 'PATCH', { end_date: '2026-05-01' }, 422)
    const updated = await req(`/api/sprints/${planned.sprint.id}`, 'PATCH', { end_date: '2026-06-21' }, 200)
    expect(updated.sprint.end_date).toBe('2026-06-21')
    expect(sprintId).toBeGreaterThan(0)
  })

  it('rejects SSRF targets on both webhook create and update', async () => {
    for (const badUrl of [
      'http://hooks.example.com/hook',
      'https://127.0.0.1/hook',
      'https://localhost/hook',
      'https://user:pass@hooks.example.com/hook',
      'https://[2002:7f00:1::]/hook',
      'https://[::127.0.0.1]/hook',
    ]) {
      await req('/api/webhooks', 'POST', { name: 'Bad', url: badUrl }, 422)
    }
    const created = await req('/api/webhooks', 'POST', { name: 'Good', url: 'https://hooks.example.com/ok' }, 201)
    await req(`/api/webhooks/${created.webhook.id}`, 'PATCH', { url: 'https://169.254.169.254/latest' }, 422)
    await req(`/api/webhooks/${created.webhook.id}`, 'PATCH', { url: 'https://user:pass@hooks.example.com/ok' }, 422)
    const updated = await req(`/api/webhooks/${created.webhook.id}`, 'PATCH', { url: 'https://hooks.example.com/v2' }, 200)
    expect(updated.webhook.url).toBe('https://hooks.example.com/v2')
  })

  it('enforces HexColor:6 on boards, labels, columns, and workspace accent and CardType on templates', async () => {
    await req('/api/boards', 'POST', { name: 'Bad Board', color: '#abc' }, 422)
    const createdBoard = await req('/api/boards', 'POST', { name: 'Hex Board', color: '#10B981' }, 201)
    expect(createdBoard.board.color).toBe('#10b981')
    await req(`/api/boards/${createdBoard.board.id}`, 'PATCH', { color: 'blue' }, 422)
    const updatedBoard = await req(`/api/boards/${createdBoard.board.id}`, 'PATCH', { color: '#2563EB' }, 200)
    expect(updatedBoard.board.color).toBe('#2563eb')

    await req('/api/labels', 'POST', { name: 'bad-label', color: '#fff' }, 422)
    const createdLabel = await req('/api/labels', 'POST', { name: 'ops', color: '#F59E0B' }, 201)
    expect(createdLabel.label.color).toBe('#f59e0b')
    await req(`/api/labels/${createdLabel.label.id}`, 'PATCH', { color: 'not-a-color' }, 422)
    const updatedLabel = await req(`/api/labels/${createdLabel.label.id}`, 'PATCH', { color: '#EF4444' }, 200)
    expect(updatedLabel.label.color).toBe('#ef4444')

    await req('/api/workspace', 'PATCH', { accent_color: '#123' }, 422)
    const updatedWs = await req('/api/workspace', 'PATCH', { accent_color: '#4A52D6' }, 200)
    expect(updatedWs.workspace.accent_color).toBe('#4a52d6')

    await req(`/api/boards/${boardId}/columns`, 'POST', { name: 'Bad Col', color: '#xyz123' }, 422)
    const createdCol = await req(`/api/boards/${boardId}/columns`, 'POST', { name: 'QA', color: '#0EA5E9' }, 201)
    expect(createdCol.column.color).toBe('#0ea5e9')
    await req(`/api/columns/${createdCol.column.id}`, 'PATCH', { color: 'teal' }, 422)
    const updatedCol = await req(`/api/columns/${createdCol.column.id}`, 'PATCH', { color: '#14B8A6' }, 200)
    expect(updatedCol.column.color).toBe('#14b8a6')

    await req(`/api/boards/${boardId}/templates`, 'POST', { name: 'Bad Tpl', default_card_type: 'story' }, 422)
    const createdTpl = await req(`/api/boards/${boardId}/templates`, 'POST', { name: 'Bug Tpl', default_card_type: 'bug' }, 201)
    expect(createdTpl.template.default_card_type).toBe('bug')
    await req(`/api/templates/${createdTpl.template.id}`, 'PATCH', { default_card_type: 'chore' }, 422)
    const updatedTpl = await req(`/api/templates/${createdTpl.template.id}`, 'PATCH', { default_card_type: 'feature' }, 200)
    expect(updatedTpl.template.default_card_type).toBe('feature')
  })

  it('validates and normalizes watched_orgs via GithubHandle on GitHub connect and settings', async () => {
    await req('/api/github/connect', 'POST', { access_token: 'ghp_test', watched_orgs: 'stacksjs, bad_org' }, 422)
    await req('/api/github/connect', 'POST', { access_token: 'ghp_test', watched_orgs: ['-leading'] }, 422)

    const wsRow = ((await db.unsafe('SELECT id FROM workspaces ORDER BY id ASC LIMIT 1')) as unknown as Array<{ id: number }>)[0]!
    const now = new Date().toISOString()
    await db.unsafe(
      `INSERT INTO github_connections (workspace_id, user_id, github_user_id, account_login, access_token, watched_orgs_json, auto_sync_enabled, auto_push_enabled, sync_prs, created_at, updated_at)
       VALUES (?, 1, '101', 'glennmichael123', 'enc', '[]', 1, 1, 0, ?, ?)`,
      [wsRow.id, now, now],
    )

    await req('/api/github/settings', 'PATCH', { watched_orgs: ['stacksjs', 'bad_underscore'] }, 422)
    await req('/api/github/settings', 'PATCH', { watched_orgs: ['bad--double'] }, 422)

    const saved = await req('/api/github/settings', 'PATCH', {
      watched_orgs: ['@StacksJS', 'hqorgs', 'home-lang', 'zig-utils', 'stacksjs'],
    }, 200)
    expect(saved.watched_orgs).toEqual(['stacksjs', 'hqorgs', 'home-lang', 'zig-utils'])

    const persisted = ((await db.unsafe('SELECT watched_orgs_json FROM github_connections WHERE workspace_id = ?', [wsRow.id])) as unknown as Array<{ watched_orgs_json: string }>)[0]!
    expect(JSON.parse(persisted.watched_orgs_json)).toEqual(['stacksjs', 'hqorgs', 'home-lang', 'zig-utils'])
  })

  it('rejects malformed snooze dates with 422 and accepts ISO dates, timestamps, or default', async () => {
    const created = await req(`/api/boards/${boardId}/cards`, 'POST', { title: 'Snooze target' }, 201)
    const cardId = created.card.id

    await req(`/api/triage/${cardId}/snooze`, 'POST', { until: 'not-a-date' }, 422)
    await req(`/api/triage/${cardId}/snooze`, 'POST', { until: '2026-02-30' }, 422)
    await req(`/api/triage/${cardId}/snooze`, 'POST', { until: 12345 }, 422)

    const dateOnly = await req(`/api/triage/${cardId}/snooze`, 'POST', { until: '2026-07-01' }, 200)
    expect(dateOnly.card.snoozed_until).toBe('2026-07-01T00:00:00.000Z')

    const isoTs = await req(`/api/triage/${cardId}/snooze`, 'POST', { until: '2026-07-02T15:30:00.000Z' }, 200)
    expect(isoTs.card.snoozed_until).toBe('2026-07-02T15:30:00.000Z')

    const defaulted = await req(`/api/triage/${cardId}/snooze`, 'POST', {}, 200)
    expect(typeof defaulted.card.snoozed_until).toBe('string')
  })

  it('validates team name and description on POST /api/teams aligned with upstream #3765', async () => {
    await req('/api/teams', 'POST', { name: 'Bad <script> Team' }, 422)
    await req('/api/teams', 'POST', { name: 'Valid Team', description: '<b>no html</b>' }, 422)
    await req('/api/teams', 'POST', { name: 'Valid Team', description: 'a'.repeat(501) }, 422)
    const created = await req('/api/teams', 'POST', { name: 'HQ Upstream', description: 'Clean description' }, 201)
    expect(created.team).toMatchObject({ name: 'HQ Upstream', description: 'Clean description', role: 'owner' })
    expect(created.workspace?.team_id).toBe(created.team.id)
  })
})
