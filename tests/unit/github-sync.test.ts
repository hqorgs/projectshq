import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { createHmac } from 'node:crypto'
import { db } from '@stacksjs/database'
import { refreshDatabase } from '@stacksjs/testing/database'
import { type FetchLike, verifyGitHubWebhookSignature } from '../../app/Services/GitHub/client'
import {
  connectGitHubAccount,
  inferCardTypeFromLabels,
  inferPriorityFromLabels,
  pickColumnForIssue,
  processGitHubWebhook,
  pushCardToGitHub,
  pushCommentToGitHub,
  syncAllEnabledRepos,
  syncSingleRepo,
} from '../../app/Services/GitHub/sync'
import { ensureUserWorkspace } from '../../app/Support/access'

function jsonRes(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(body === null ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  })
}

describe('GitHub bidirectional sync engine', () => {
  const testEmail = `gh-sync-${Date.now()}@projectshq.test`
  let userId = 0
  let workspaceId = 0

  beforeAll(async () => {
    await refreshDatabase()
    const now = new Date().toISOString()
    await db.unsafe(
      `INSERT INTO users (name, email, password, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`,
      ['Sync Tester', testEmail, 'hashed-test-password', now, now],
    )
    const u = ((await db.unsafe('SELECT id FROM users WHERE email = ? LIMIT 1', [testEmail])) as unknown as Array<{ id: number }>)[0]
    userId = u!.id
    const ws = await ensureUserWorkspace({ id: userId, name: 'Sync Tester', email: testEmail })
    workspaceId = ws.id
  })

  afterAll(async () => {
    await db.unsafe('DELETE FROM activity_logs WHERE workspace_id = ?', [workspaceId])
    await db.unsafe('DELETE FROM card_comments WHERE card_id IN (SELECT id FROM cards WHERE board_id IN (SELECT id FROM boards WHERE workspace_id = ?))', [workspaceId])
    await db.unsafe('DELETE FROM card_checklists WHERE card_id IN (SELECT id FROM cards WHERE board_id IN (SELECT id FROM boards WHERE workspace_id = ?))', [workspaceId])
    await db.unsafe('DELETE FROM cards WHERE board_id IN (SELECT id FROM boards WHERE workspace_id = ?)', [workspaceId])
    await db.unsafe('DELETE FROM sprints WHERE board_id IN (SELECT id FROM boards WHERE workspace_id = ?)', [workspaceId])
    await db.unsafe('DELETE FROM github_repos WHERE connection_id IN (SELECT id FROM github_connections WHERE workspace_id = ?)', [workspaceId])
    await db.unsafe('DELETE FROM github_connections WHERE workspace_id = ?', [workspaceId])
    await db.unsafe('DELETE FROM board_columns WHERE board_id IN (SELECT id FROM boards WHERE workspace_id = ?)', [workspaceId])
    await db.unsafe('DELETE FROM boards WHERE workspace_id = ?', [workspaceId])
    await db.unsafe('DELETE FROM workspaces WHERE id = ?', [workspaceId])
    await db.unsafe('DELETE FROM users WHERE id = ?', [userId])
  })

  it('infers priority, type, and destination column from GitHub issue state and labels', () => {
    expect(inferPriorityFromLabels([{ name: 'P0', color: '#e11d48' }])).toBe('urgent')
    expect(inferPriorityFromLabels([{ name: 'high-priority', color: '#f97316' }])).toBe('high')
    expect(inferPriorityFromLabels([{ name: 'good first issue', color: '#64748b' }])).toBe('low')
    expect(inferCardTypeFromLabels([{ name: 'bug', color: '#e11d48' }])).toBe('bug')
    expect(inferCardTypeFromLabels([{ name: 'enhancement', color: '#2563eb' }])).toBe('feature')

    const cols = [
      { id: 1, board_id: 1, name: 'Backlog', slug: 'backlog', color: '#64748b', position: 0, wip_limit: null, github_state_mapping: 'open', github_label_mapping: 'backlog' },
      { id: 2, board_id: 1, name: 'To Do', slug: 'to-do', color: '#3b82f6', position: 1, wip_limit: null, github_state_mapping: 'open', github_label_mapping: null },
      { id: 3, board_id: 1, name: 'In Progress', slug: 'in-progress', color: '#f59e0b', position: 2, wip_limit: 5, github_state_mapping: 'open', github_label_mapping: 'in-progress' },
      { id: 4, board_id: 1, name: 'Done', slug: 'done', color: '#10b981', position: 3, wip_limit: null, github_state_mapping: 'closed', github_label_mapping: null },
    ]
    expect(pickColumnForIssue(cols, 'closed', []).id).toBe(4)
    expect(pickColumnForIssue(cols, 'open', [{ name: 'in-progress', color: '#f59e0b' }]).id).toBe(3)
    expect(pickColumnForIssue(cols, 'open', []).id).toBe(2)
  })

  it('verifies HMAC-SHA256 GitHub webhook signatures', () => {
    const secret = 'whsec_test_projectshq'
    const body = JSON.stringify({ action: 'opened', issue: { number: 10 } })
    const sig = `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`
    expect(verifyGitHubWebhookSignature(secret, body, sig)).toBe(true)
    expect(verifyGitHubWebhookSignature(secret, body, 'sha256=deadbeef')).toBe(false)
    expect(verifyGitHubWebhookSignature('', body, sig)).toBe(false)
  })

  it('connects GitHub, discovers repos, pulls issues with ETag caching, pushes cards & comments, and handles webhooks', async () => {
    const apiCalls: Array<{ method: string, url: string, body?: any }> = []
    let issuesFetchCount = 0

    const mockFetch: FetchLike = async (input, init) => {
      const url = String(input)
      const method = init?.method || 'GET'
      const body = init?.body ? JSON.parse(String(init.body)) : undefined
      apiCalls.push({ method, url, body })

      if (url.endsWith('/user')) {
        return jsonRes({ id: 77, login: 'chrisbbreuer', name: 'Chris', avatar_url: 'https://avatars.githubusercontent.com/u/77', html_url: 'https://github.com/chrisbbreuer' }, 200, { 'x-oauth-scopes': 'repo, read:org' })
      }
      if (url.includes('/user/orgs')) {
        return jsonRes([{ id: 10, login: 'hqorgs', avatar_url: '', description: 'HQ Orgs' }])
      }
      if (url.includes('/user/repos')) {
        return jsonRes([
          {
            id: 5001,
            full_name: 'hqorgs/bughq',
            name: 'bughq',
            owner: { login: 'hqorgs' },
            description: 'Error tracking on Stacks',
            html_url: 'https://github.com/hqorgs/bughq',
            private: false,
            archived: false,
            default_branch: 'main',
            open_issues_count: 2,
            updated_at: '2026-12-13T12:00:00Z',
          },
        ])
      }
      if (url.includes('/repos/hqorgs/bughq/issues/comments?') && method === 'GET') {
        return jsonRes([
          {
            id: 9001,
            issue_url: 'https://api.github.com/repos/hqorgs/bughq/issues/101',
            body: 'Reproduced on Safari 18.',
            html_url: 'https://github.com/hqorgs/bughq/issues/101#issuecomment-9001',
            user: { login: 'chrisbbreuer', avatar_url: '' },
            created_at: '2026-12-13T12:10:00Z',
            updated_at: '2026-12-13T12:10:00Z',
          },
        ])
      }
      if (url.includes('/repos/hqorgs/bughq/issues') && method === 'GET') {
        issuesFetchCount++
        const headers = init?.headers as Record<string, string> | undefined
        if (headers?.['If-None-Match'] === '"etag-v1"')
          return new Response(null, { status: 304 })
        return jsonRes([
          {
            id: 8001,
            number: 101,
            title: 'Fix horizontal scroll on mobile toolbar',
            body: 'Steps to reproduce...',
            state: 'open',
            html_url: 'https://github.com/hqorgs/bughq/issues/101',
            labels: [{ name: 'bug', color: 'e11d48' }, { name: 'in-progress', color: 'f59e0b' }],
            assignee: { login: 'chrisbbreuer', avatar_url: '' },
            comments: 1,
            created_at: '2026-12-13T12:00:00Z',
            updated_at: '2026-12-13T12:05:00Z',
            closed_at: null,
          },
          {
            id: 8002,
            number: 102,
            title: 'Draft PR should be skipped when sync_prs is false',
            body: '',
            state: 'open',
            html_url: 'https://github.com/hqorgs/bughq/pull/102',
            labels: [],
            pull_request: { url: 'https://api.github.com/repos/hqorgs/bughq/pulls/102' },
            comments: 0,
            created_at: '2026-12-13T12:00:00Z',
            updated_at: '2026-12-13T12:05:00Z',
            closed_at: null,
          },
        ], 200, { etag: '"etag-v1"' })
      }
      if (url.endsWith('/repos/hqorgs/bughq/issues') && method === 'POST') {
        return jsonRes({
          id: 8099,
          number: 199,
          title: body.title,
          body: body.body,
          state: 'open',
          html_url: 'https://github.com/hqorgs/bughq/issues/199',
          labels: [],
          comments: 0,
          created_at: '2026-12-13T13:00:00Z',
          updated_at: '2026-12-13T13:00:00Z',
          closed_at: null,
        }, 201)
      }
      if (url.endsWith('/repos/hqorgs/bughq/issues/199') && method === 'PATCH') {
        return jsonRes({
          id: 8099,
          number: 199,
          title: body.title,
          body: body.body,
          state: body.state || 'closed',
          html_url: 'https://github.com/hqorgs/bughq/issues/199',
          labels: [],
          comments: 0,
          created_at: '2026-12-13T13:00:00Z',
          updated_at: '2026-12-13T13:10:00Z',
          closed_at: '2026-12-13T13:10:00Z',
        })
      }
      if (url.endsWith('/repos/hqorgs/bughq/issues/199/comments') && method === 'POST') {
        return jsonRes({
          id: 9055,
          body: body.body,
          html_url: 'https://github.com/hqorgs/bughq/issues/199#issuecomment-9055',
          user: { login: 'chrisbbreuer' },
          created_at: '2026-12-13T13:15:00Z',
          updated_at: '2026-12-13T13:15:00Z',
        }, 201)
      }

      throw new Error(`Unexpected mock GitHub call: ${method} ${url}`)
    }

    // 1. Connect & discover
    const connected = await connectGitHubAccount({
      workspaceId,
      userId,
      actorName: 'Sync Tester',
      accessToken: 'ghp_test_token_for_sync_suite',
      fetcher: mockFetch,
    })
    expect(connected.connection.account_login).toBe('chrisbbreuer')
    expect(connected.connection.access_token.startsWith('enc:v1:')).toBe(true)
    expect(connected.repos.length).toBe(1)
    expect(connected.repos[0]?.full_name).toBe('hqorgs/bughq')

    // 2. Enable & sync all repos -> pulls #101 + its comment, skips PR #102
    const firstSync = await syncAllEnabledRepos(connected.connection.id, { enableAll: true, fetcher: mockFetch })
    expect(firstSync.reposSynced).toBe(1)
    expect(firstSync.created).toBe(1)
    expect(firstSync.commentsSynced).toBe(1)

    // 3. Second sync hits ETag 304 Not Modified
    const secondSync = await syncSingleRepo(connected.connection.id, connected.repos[0]!.id, { fetcher: mockFetch })
    expect(secondSync.notModified).toBe(true)
    expect(issuesFetchCount).toBe(2)

    // 4. Push a local card to GitHub -> creates issue #199
    const localCard = ((await db.unsafe(
      'SELECT * FROM cards WHERE board_id IN (SELECT id FROM boards WHERE workspace_id = ?) AND github_issue_number IS NULL LIMIT 1',
      [workspaceId],
    )) as unknown as any[])[0]
    expect(localCard).toBeDefined()

    const createdPush = await pushCardToGitHub(localCard.id, { targetRepo: 'hqorgs/bughq', fetcher: mockFetch })
    expect(createdPush.action).toBe('created')
    expect(createdPush.card.github_issue_number).toBe(199)
    expect(createdPush.card.github_sync_status).toBe('synced')

    // 5. Move card to Done column and push -> closes issue #199 on GitHub
    const doneCol = ((await db.unsafe(
      'SELECT id FROM board_columns WHERE board_id = ? AND github_state_mapping = \'closed\' LIMIT 1',
      [localCard.board_id],
    )) as unknown as Array<{ id: number }>)[0]
    await db.unsafe('UPDATE cards SET column_id = ? WHERE id = ?', [doneCol!.id, localCard.id])

    const closedPush = await pushCardToGitHub(localCard.id, { fetcher: mockFetch })
    expect(closedPush.action).toBe('updated')
    expect(closedPush.card.github_state).toBe('closed')

    // 6. Post a comment to GitHub
    const now = new Date().toISOString()
    await db.unsafe(
      'INSERT INTO card_comments (card_id, user_id, author_name, body, posted_to_github, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?)',
      [localCard.id, userId, 'Sync Tester', 'Shipped fix in production.', now, now],
    )
    const comment = ((await db.unsafe('SELECT id FROM card_comments WHERE card_id = ? ORDER BY id DESC LIMIT 1', [localCard.id])) as unknown as Array<{ id: number }>)[0]
    const pushedComment = await pushCommentToGitHub(comment!.id, { fetcher: mockFetch })
    expect(Boolean(pushedComment.posted_to_github)).toBe(true)
    expect(pushedComment.github_comment_id).toBe('9055')

    // 7. Process inbound webhook closing issue #101
    const webhookRes = await processGitHubWebhook('issues', {
      action: 'closed',
      repository: { full_name: 'hqorgs/bughq' },
      issue: {
        id: 8001,
        number: 101,
        title: 'Fix horizontal scroll on mobile toolbar',
        body: 'Resolved',
        state: 'closed',
        html_url: 'https://github.com/hqorgs/bughq/issues/101',
        labels: [{ name: 'bug', color: 'e11d48' }],
        updated_at: '2026-12-13T14:00:00Z',
      },
    })
    expect(webhookRes.handled).toBe(true)
    const synced101 = ((await db.unsafe('SELECT github_state FROM cards WHERE github_repo = ? AND github_issue_number = 101 LIMIT 1', ['hqorgs/bughq'])) as unknown as Array<{ github_state: string }>)[0]
    expect(synced101?.github_state).toBe('closed')
  })
})
