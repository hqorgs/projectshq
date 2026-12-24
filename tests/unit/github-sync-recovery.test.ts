import { beforeEach, expect, it } from 'bun:test'
import { db } from '@stacksjs/database'
import { refreshDatabase } from '@stacksjs/testing/database'
import { type FetchLike, listAccessibleRepos, listIssueComments, listRepoIssues, listUserOrgs } from '../../app/Services/GitHub/client'
import {
  connectGitHubAccount,
  discoverRepositories,
  inferCardTypeFromLabels,
  inferPriorityFromLabels,
  processGitHubWebhook,
  pushCardToGitHub,
  pushCommentToGitHub,
  remapRepository,
  syncAllEnabledRepos,
  syncDueConnections,
  syncSingleRepo,
} from '../../app/Services/GitHub/sync'

const issue = { id: 41, number: 7, title: 'Example', body: '', state: 'open', labels: [], html_url: 'https://example.test/issues/7', comments: 0, updated_at: '2026-01-01T00:00:00Z' }
const repository = { full_name: 'org/demo' }
beforeEach(async () => {
  await refreshDatabase()
  await db.unsafe("INSERT INTO users (id, name, email, password) VALUES (1, 'Alex', 'alex@example.test', 'unused'), (2, 'Alex', 'alex2@example.test', 'unused')")
})

async function fixture(id: number) {
  await db.unsafe("INSERT INTO workspaces (id, name, slug, owner_id) VALUES (?, 'Demo', ?, ?)", [id, 'demo-' + id, id])
  await db.unsafe("INSERT INTO github_connections (id, user_id, workspace_id, account_login, access_token) VALUES (?, ?, ?, 'org', 'fixture')", [id, id, id])
  await db.unsafe("INSERT INTO github_repos (id, connection_id, github_repo_id, full_name, owner, name, sync_enabled) VALUES (?, ?, '72', 'org/demo', 'org', 'demo', 1)", [id, id])
}

it('keeps each synced issue on a board that owns its column', async () => {
  await fixture(1)
  await fixture(2)
  const fetcher = async () => Response.json([issue])
  await syncSingleRepo(1, 1, { fetcher })
  await syncSingleRepo(2, 2, { fetcher })
  const rows = await db.unsafe('SELECT c.board_id, col.board_id AS column_board FROM cards c JOIN board_columns col ON col.id = c.column_id ORDER BY c.board_id')
  expect(rows).toEqual([{ board_id: 1, column_board: 1 }, { board_id: 2, column_board: 2 }])
})

it('preserves the newer issue if events arrive out of order', async () => {
  await fixture(1)
  await processGitHubWebhook('issues', { repository, issue: { ...issue, title: 'New', updated_at: '2026-01-02T00:00:00Z' } })
  await processGitHubWebhook('issues', { repository, issue })
  expect(await db.unsafe('SELECT title FROM cards')).toEqual([{ title: 'New' }])
})

it('updates the body of an edited comment', async () => {
  await fixture(1)
  await processGitHubWebhook('issues', { repository, issue })
  for (const action of ['created', 'edited'])
    await processGitHubWebhook('issue_comment', { repository, issue, action, comment: { id: 56, body: action } })
  expect(await db.unsafe('SELECT body FROM card_comments')).toEqual([{ body: 'edited' }])
})

function pages(count: number) {
  return async (input: string | URL | Request) => {
    const params = new URL(String(input)).searchParams
    const size = Number(params.get('per_page'))
    const offset = (Number(params.get('page') || 1) - 1) * size
    return Response.json(Array.from({ length: Math.min(size, count - offset) }, (_, i) => ({ ...issue, id: offset + i + 1, number: offset + i + 1 })))
  }
}

it('imports all 301 issues', async () => {
  const data = await listRepoIssues('fixture', repository.full_name, { fetcher: pages(301) })
  expect(data.issues.length).toBe(301)
})

it('imports all 51 comments', async () => {
  const data = await listIssueComments('fixture', repository.full_name, 7, pages(51))
  expect(data.length).toBe(51)
})

it('clears the previous GitHub assignee when the issue is unassigned', async () => {
  await fixture(1)
  const assigned = { ...issue, assignee: { login: 'alex', avatar_url: 'https://example.test/a' } }
  await syncSingleRepo(1, 1, { fetcher: async () => Response.json([assigned]) })
  await syncSingleRepo(1, 1, { fetcher: async () => Response.json([{ ...issue, updated_at: '2026-01-03T00:00:00Z', assignee: null }]) })
  expect(await db.unsafe('SELECT assignee_name FROM cards')).toEqual([{ assignee_name: null }])
})

it('does not import a previously unseen deleted comment as a new one', async () => {
  await fixture(1)
  await processGitHubWebhook('issues', { repository, issue })
  await processGitHubWebhook('issue_comment', { repository, issue, action: 'deleted', comment: { id: 56, body: 'Removed' } })
  expect(await db.unsafe('SELECT body FROM card_comments')).toEqual([])
})

it('retries missing comments even when the issue list has not changed', async () => {
  await fixture(1)
  let attempts = 0
  const fetcher = async (input: string | URL | Request, options?: RequestInit) => {
    if (String(input).includes('/comments')) {
      attempts++
      return attempts <= 3
        ? Response.json({ message: 'Unavailable' }, { status: 503 })
        : Response.json([{ id: 51, body: 'Retried', html_url: issue.html_url }])
    }
    if (new Headers(options?.headers).has('If-None-Match'))
      return new Response(null, { status: 304 })
    return Response.json([{ ...issue, comments: 1 }], { headers: { etag: '"v1"' } })
  }
  const partial = await syncAllEnabledRepos(1, { fetcher })
  expect(partial.failed).toBe(1)
  expect(partial.reposSynced).toBe(0)
  const retry = await syncSingleRepo(1, 1, { fetcher })
  expect(retry.notModified).toBe(true)
  expect(retry.commentsSynced).toBe(1)
  expect(await db.unsafe('SELECT body FROM card_comments')).toEqual([{ body: 'Retried' }])
})

it('dispatches by verified connection and stable repo ID and never restores deleted text', async () => {
  await fixture(1)
  await fixture(2)
  const event = { repository: { id: 72, full_name: 'org/renamed' }, issue }
  await processGitHubWebhook('issues', event, [])
  expect(await db.unsafe('SELECT id FROM cards')).toHaveLength(0)
  await processGitHubWebhook('issues', event, [1, 2])
  const comment = { id: 9, body: 'original', user: { login: 'original' }, updated_at: issue.updated_at }
  await processGitHubWebhook('issue_comment', { ...event, action: 'created', comment }, [1, 2])
  await processGitHubWebhook('issue_comment', { ...event, action: 'edited', comment: { ...comment, body: 'new', user: { login: 'editor' }, updated_at: '2026-01-02T01:00:00Z' } }, [2])
  await processGitHubWebhook('issue_comment', { ...event, action: 'deleted', comment }, [1])
  await processGitHubWebhook('issue_comment', { ...event, action: 'created', comment }, [1, 2])
  expect(await db.unsafe('SELECT card_id, author_name, body FROM card_comments')).toEqual([{ card_id: 2, author_name: 'original', body: 'new' }])
})

it('moves cards and columns together and rejects a foreign remap atomically', async () => {
  await fixture(1)
  await fixture(2)
  await processGitHubWebhook('issues', { repository, issue })
  await db.unsafe("UPDATE github_repos SET etag = 'old' WHERE id = 1")
  await expect(remapRepository(1, 1, 2, false)).rejects.toThrow('active board')
  expect(await db.unsafe('SELECT board_id, etag FROM github_repos WHERE id = 1')).toEqual([{ board_id: 1, etag: 'old' }])
  await remapRepository(1, 1, null, true)
  expect(await db.unsafe('SELECT c.board_id, col.board_id AS owner, r.etag FROM cards c JOIN board_columns col ON c.column_id = col.id JOIN github_repos r ON r.board_id = c.board_id WHERE r.id = 1'))
    .toEqual([{ board_id: 3, owner: 3, etag: null }])
  await remapRepository(1, 1, null, false)
  expect(await db.unsafe('SELECT board_id FROM cards ORDER BY id')).toEqual([{ board_id: 1 }, { board_id: 2 }])
})

it('protects pending edits during a failed push and rejects repository overrides', async () => {
  await fixture(1)
  await processGitHubWebhook('issues', { repository, issue })
  await db.unsafe("UPDATE cards SET title = 'local', github_sync_status = 'pending_push'")
  let calls = 0
  const fetcher: FetchLike = async () => {
    calls++
    return Response.json({}, { status: 422 })
  }
  await expect(pushCardToGitHub(1, { fetcher, targetRepo: 'other/repo' })).rejects.toThrow('another repository')
  expect(calls).toBe(0)
  await expect(pushCardToGitHub(1, { fetcher })).rejects.toThrow('422')
  const remote = { ...issue, title: 'overwrite', updated_at: '2026-03-01T00:00:00Z' }
  await processGitHubWebhook('issues', { repository, issue: remote })
  const result = await syncSingleRepo(1, 1, { fetcher: async () => Response.json([remote]) })
  expect(result.skipped).toBe(1)
  expect(result.updated).toBe(0)
  expect(await db.unsafe('SELECT title, github_sync_status FROM cards')).toEqual([{ title: 'local', github_sync_status: 'error' }])
})

it('replaces only workflow labels, omits unmapped state, and preserves local assignment', async () => {
  await fixture(1)
  await processGitHubWebhook('issues', { repository, issue: { ...issue, labels: ['bug', 'in-progress'], assignee: { login: 'remote' } } })
  await db.unsafe("UPDATE cards SET column_id = 4, assignee_user_id = 1, assignee_name = 'Alex'")
  const sent: Array<{ labels: string[], state?: string }> = []
  const fetcher: FetchLike = async (input, init) => {
    const body = JSON.parse(String(init?.body))
    sent.push(body)
    return Response.json({ ...issue, ...body })
  }
  await pushCardToGitHub(1, { fetcher })
  expect(sent[0]?.labels).toEqual(['bug', 'in-review'])
  const remote = { ...issue, labels: sent[0]?.labels, assignee: null, updated_at: '2026-03-01T00:00:00Z' }
  await processGitHubWebhook('issues', { repository, issue: remote })
  expect(await db.unsafe('SELECT column_id, github_assignee, assignee_name FROM cards')).toEqual([{ column_id: 4, github_assignee: null, assignee_name: 'Alex' }])
  await db.unsafe("UPDATE board_columns SET github_state_mapping = 'none' WHERE id = 4")
  await db.unsafe("UPDATE cards SET github_state = 'closed'")
  await pushCardToGitHub(1, { fetcher })
  expect(sent[1]).not.toHaveProperty('state')
})

async function unpublishedCard() {
  await fixture(1)
  await remapRepository(1, 1, null, true)
  await db.unsafe("INSERT INTO cards (board_id, column_id, card_key, title) VALUES (1, 5, 'TEST-1', 'Publish me')")
}

it('saves an issue ID before reconciling Done and serializes concurrent retries', async () => {
  await unpublishedCard()
  let posts = 0
  let patches = 0
  const fetcher: FetchLike = async (input, init) => {
    if (init?.method === 'POST') {
      await Bun.sleep(25)
      posts++
      return Response.json(issue, { status: 201 })
    }
    patches++
    return patches === 1 ? Response.json({}, { status: 503 }) : Response.json({ ...issue, state: 'closed' })
  }
  const pushes = await Promise.allSettled([pushCardToGitHub(1, { fetcher }), pushCardToGitHub(1, { fetcher })])
  expect(pushes.filter(p => p.status === 'fulfilled')).toHaveLength(1)
  expect(posts).toBe(1)
  expect(patches).toBe(2)
  expect(await db.unsafe('SELECT github_state, github_issue_number, github_sync_status FROM cards')).toEqual([{ github_state: 'closed', github_issue_number: 7, github_sync_status: 'synced' }])
})

it('reconciles lost POST responses for both issues and comments without duplicate creates', async () => {
  await unpublishedCard()
  let body = ''
  let posts = 0
  const fetcher: FetchLike = async (input, init) => {
    if (init?.method === 'POST') {
      body = JSON.parse(String(init.body)).body
      posts++
      throw new Error('lost response')
    }
    return Response.json(init?.method === 'PATCH' ? { ...issue, state: 'closed' } : [{ ...issue, body }])
  }
  await expect(pushCardToGitHub(1, { fetcher })).rejects.toThrow('lost response')
  await pushCardToGitHub(1, { fetcher })
  await db.unsafe("INSERT INTO card_comments (card_id, author_name, body) VALUES (1, 'Alex', 'A test')")
  await expect(pushCommentToGitHub(1, { fetcher })).rejects.toThrow('lost response')
  await pushCommentToGitHub(1, { fetcher })
  await pushCommentToGitHub(1, { fetcher })
  expect(posts).toBe(2)
  expect(await db.unsafe('SELECT posted_to_github, github_comment_id FROM card_comments')).toEqual([{ posted_to_github: 1, github_comment_id: '41' }])
})

it('discovers every page, including more than six repository pages', async () => {
  expect(await listUserOrgs('fixture', pages(101))).toHaveLength(101)
  expect(await listAccessibleRepos('fixture', { fetcher: pages(601) })).toHaveLength(601)
})

it('keeps bindings across repository renames but disables them on account replacement', async () => {
  await fixture(1)
  await processGitHubWebhook('issues', { repository, issue })
  const repo = { id: 72, owner: { login: 'new' }, name: 'app', full_name: 'new/app' }
  const fetcher: FetchLike = async (url) => {
    if (String(url).endsWith('/user'))
      return Response.json({ id: 33, login: 'someone' })
    return Response.json(String(url).includes('/user/orgs') ? [] : [repo])
  }
  const [renamed] = await discoverRepositories(1, { fetcher })
  expect(renamed).toMatchObject({ id: 1, board_id: 1, owner: 'new', name: 'app', sync_enabled: 1 })
  expect(await db.unsafe('SELECT github_repo FROM cards')).toEqual([{ github_repo: 'new/app' }])
  const result = await connectGitHubAccount({ workspaceId: 1, userId: 1, actorName: 'Alex', accessToken: 'new', fetcher })
  expect(result.repos[0]).toMatchObject({ id: 1, board_id: 1, sync_enabled: 0 })
  expect(result.repos[0]).not.toHaveProperty('sync_lock')
})

it('retains known mappings during a partial organization discovery and records a partial status', async () => {
  await fixture(1)
  await db.unsafe('UPDATE github_connections SET watched_orgs_json = ?', [JSON.stringify(['org', 'new'])])
  const fetcher: FetchLike = async (url) => {
    if (String(url).includes('/orgs/org/'))
      return Response.json({}, { status: 403 })
    return Response.json(String(url).includes('/orgs/new/') ? [{ id: 2, owner: { login: 'new' }, name: 'app', full_name: 'new/app' }] : [])
  }
  await expect(discoverRepositories(1, { fetcher })).rejects.toThrow('incomplete for org')
  expect(await db.unsafe('SELECT full_name FROM github_repos ORDER BY id')).toEqual([{ full_name: 'org/demo' }, { full_name: 'new/app' }])
  expect(await db.unsafe('SELECT last_sync_status FROM github_connections')).toEqual([{ last_sync_status: 'partial' }])
})

it('uses the saved interval and excludes archived repositories from automatic sync', async () => {
  await fixture(1)
  await fixture(2)
  await db.unsafe("UPDATE github_connections SET last_synced_at = '2026-01-01T00:00:00Z', sync_interval_minutes = id * 5")
  await db.unsafe('UPDATE github_repos SET is_archived = 1 WHERE id = 1')
  let calls = 0
  const result = await syncDueConnections({
    now: new Date('2026-01-01T00:06:00Z'),
    fetcher: async () => {
      calls++
      return Response.json([])
    },
  })
  expect(result.syncedConnections).toBe(1)
  expect(calls).toBe(0)
})

it('matches labels at token boundaries', () => {
  for (const name of ['workflow', 'debug', 'highlight', 'epicenter']) {
    const labels = [{ name, color: '#ffffff' }]
    expect(inferPriorityFromLabels(labels)).toBe('medium')
    expect(inferCardTypeFromLabels(labels)).toBe('issue')
  }
})

it('does not accept credentials if production APP_KEY is empty', async () => {
  await fixture(1)
  const original = { APP_ENV: Bun.env.APP_ENV, APP_KEY: Bun.env.APP_KEY }
  try {
    Bun.env.APP_ENV = 'production'
    Bun.env.APP_KEY = ''
    const fetcher: FetchLike = async () => Response.json([])
    await expect(connectGitHubAccount({ workspaceId: 1, userId: 1, actorName: 'Alex', accessToken: 'unsafe', fetcher })).rejects.toThrow('APP_KEY')
    expect(await db.unsafe('SELECT access_token FROM github_connections')).toEqual([{ access_token: 'fixture' }])
  }
  finally {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined)
        delete Bun.env[key]
      else
        Bun.env[key] = value
    }
  }
})

it('advances the remote revision without counting a timestamp-only change', async () => {
  await fixture(1)
  const latest = { ...issue, updated_at: '2026-02-01T00:00:00Z' }
  await syncSingleRepo(1, 1, { fetcher: async () => Response.json([issue]) })
  const result = await syncSingleRepo(1, 1, { fetcher: async () => Response.json([latest]) })
  expect(result).toMatchObject({ checked: 1, changed: 0, skipped: 1, updated: 0 })
  await processGitHubWebhook('issues', { repository, issue: { ...issue, title: 'late', updated_at: '2026-01-20T00:00:00Z' } })
  expect(await db.unsafe('SELECT title, revision FROM cards')).toEqual([{ title: issue.title, revision: 1 }])
})

it('runs repositories independently with a concurrency limit and one unified board', async () => {
  await fixture(1)
  for (let id = 2; id <= 5; id++) {
    await db.unsafe('INSERT INTO github_repos (id, connection_id, github_repo_id, full_name, owner, name, sync_enabled) VALUES (?, 1, ?, ?, ?, ?, 1)',
      [id, String(id), `org/${id}`, 'org', String(id)])
  }
  let active = 0
  let peak = 0
  const fetcher: FetchLike = async (input, init) => {
    expect(init?.signal).toBeDefined()
    active++
    peak = Math.max(peak, active)
    await Bun.sleep(20)
    active--
    return Response.json([issue])
  }
  const result = await syncAllEnabledRepos(1, { fetcher })
  expect(result.errors).toEqual([])
  expect(result.created).toBe(5)
  expect(peak).toBe(3)
  expect(await db.unsafe('SELECT id FROM boards')).toHaveLength(1)
})

it('deduplicates paginated comments and retries a transient second-page failure', async () => {
  let secondPage = 0
  const fetcher: FetchLike = async (input) => {
    if (String(input).endsWith('&page=1'))
      return pages(50)(input)
    if (++secondPage === 1)
      return Response.json({}, { status: 503 })
    return Response.json([{ id: 50 }, { id: 51 }])
  }
  const comments = await listIssueComments('fixture', repository.full_name, 7, fetcher)
  expect(comments).toHaveLength(51)
  expect(secondPage).toBe(2)
})

it('registers and executes the scheduled callback against the isolated test database', async () => {
  await fixture(1)
  await db.unsafe('UPDATE github_repos SET sync_enabled = 0')
  const { Schedule } = await import('@stacksjs/scheduler')
  const { default: register } = await import('../../app/Scheduler')
  register()
  try {
    await Bun.sleep(1)
    const task = Schedule.listJobs().find(job => job.name === 'github-auto-sync')
    expect(task?.enabled).toBe(true)
    expect(task?.pattern).toBe('* * * * *')
    await Schedule.runNow('github-auto-sync', { inProcess: true })
    expect(await db.unsafe('SELECT last_sync_status FROM github_connections')).toEqual([{ last_sync_status: 'ok' }])
    await db.unsafe("INSERT INTO cli_connect_sessions (code, confirm_code, app_name, status, expires_at) VALUES ('abc', 'abc', 'CLI', 'pending', 1)")
    await Schedule.runNow('expire-cli-connect-sessions', { inProcess: true })
    expect(await db.unsafe('SELECT id FROM cli_connect_sessions')).toHaveLength(0)
  }
  finally {
    await Schedule.gracefulShutdown()
  }
})

it('does not publish a later local-only edit while waiting for another push', async () => {
  await fixture(1)
  await processGitHubWebhook('issues', { repository, issue })
  const { withRepository } = await import('../../app/Services/GitHub/repository')
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const lease = withRepository(1, 1, async () => {
    entered.resolve()
    await release.promise
  })
  await entered.promise
  let published = false
  const push = pushCardToGitHub(1, { expectedRevision: 1, fetcher: async () => {
    published = true
    return Response.json(issue)
  } })
  await Bun.sleep(15)
  await db.unsafe("UPDATE cards SET title = 'Local only', revision = 2 WHERE id = 1")
  release.resolve()
  await lease
  await expect(push).rejects.toThrow('changed')
  expect(published).toBe(false)
})

it('stops at GitHub\'s request limit and says so, without asking for the other repositories', async () => {
  await fixture(1)
  for (let id = 2; id <= 30; id++)
    await db.unsafe("INSERT INTO github_repos (id, connection_id, github_repo_id, full_name, owner, name, sync_enabled) VALUES (?, 1, ?, ?, 'org', ?, 1)", [id, String(100 + id), `org/r${id}`, `r${id}`])
  let requests = 0
  const fetcher: FetchLike = async () => {
    requests++
    return Response.json({}, { status: 403, headers: { 'x-ratelimit-remaining': '0' } })
  }
  const total = await syncAllEnabledRepos(1, { fetcher })
  expect(requests).toBeLessThanOrEqual(3)
  expect(total.reposSynced).toBe(0)
  const [conn] = await db.unsafe('SELECT last_sync_status, last_sync_summary FROM github_connections') as Array<{ last_sync_status: string, last_sync_summary: string }>
  expect(conn).toEqual({
    last_sync_status: 'error',
    last_sync_summary: 'Synced 0 of 30 repositories. GitHub\'s request limit was reached, so the rest will sync when it resets, within the hour.',
  })
})

it('does not call a refused repository a request limit', async () => {
  await fixture(1)
  await syncAllEnabledRepos(1, { fetcher: async () => Response.json({}, { status: 403, headers: { 'x-ratelimit-remaining': '4999' } }) })
  const [conn] = await db.unsafe('SELECT last_sync_summary FROM github_connections') as Array<{ last_sync_summary: string }>
  expect(conn?.last_sync_summary).toBe('Synced 0 of 1 repository. 1 problem, starting with org/demo: GitHub API 403 on GET /repos/org/demo/issues?state=all&sort=updated&direction=desc&per_page=100&page=1')
})
