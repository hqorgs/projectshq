import { createHmac, timingSafeEqual } from 'node:crypto'

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

export interface GitHubUser {
  id: number
  login: string
  name: string | null
  avatar_url: string
  html_url: string
}

export interface GitHubOrg {
  id: number
  login: string
  avatar_url: string
  description: string | null
}

export interface GitHubRepository {
  id: number
  full_name: string
  name: string
  owner: { login: string, avatar_url?: string }
  description: string | null
  html_url: string
  private: boolean
  archived: boolean
  default_branch: string
  open_issues_count: number
  updated_at: string
}

export interface GitHubLabel {
  name: string
  color?: string
}

export interface GitHubIssue {
  id: number
  number: number
  title: string
  body: string | null
  state: 'open' | 'closed'
  html_url: string
  labels: Array<GitHubLabel | string>
  assignee?: { login: string, avatar_url?: string } | null
  assignees?: Array<{ login: string, avatar_url?: string }>
  milestone?: { number: number, title?: string, state?: string, due_on?: string | null } | null
  pull_request?: Record<string, unknown>
  comments: number
  created_at: string
  updated_at: string
  closed_at: string | null
}

export interface GitHubComment {
  id: number
  /** Names the issue, on a list of a whole repository's comments. */
  issue_url?: string
  body: string
  html_url: string
  user: { login: string, avatar_url?: string } | null
  created_at: string
  updated_at: string
}

const GITHUB_API_BASE = 'https://api.github.com'

function authHeaders(token: string, extra?: Record<string, string>): Record<string, string> {
  return {
    'Accept': 'application/vnd.github+json',
    'Authorization': `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'ProjectsHQ-Sync/1.0',
    ...extra,
  }
}

async function githubRequest<T>(
  path: string,
  token: string,
  options: {
    method?: string
    body?: unknown
    headers?: Record<string, string>
    fetcher?: FetchLike
  } = {},
): Promise<{ status: number, data: T | null, headers: Headers }> {
  const fetcher = options.fetcher ?? fetch
  const method = options.method ?? 'GET'
  const headers = authHeaders(token, options.headers)
  if (options.body !== undefined)
    headers['Content-Type'] = 'application/json'
  if (!token)
    throw new Error('Reconnect GitHub or verify APP_KEY. The stored token could not be read.')

  for (let attempt = 0; ; attempt++) {
    // The GraphQL requests here only read, so they are as safe to repeat as a GET.
    const retry = (method === 'GET' || path === '/graphql') && attempt < 2
    const delay = 150 * 2 ** attempt
    let res: Response
    let text: string
    try {
      res = await fetcher(`${GITHUB_API_BASE}${path}`, {
        method,
        headers,
        signal: AbortSignal.timeout(15_000),
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      })
      text = await res.text()
    }
    catch (error) {
      if (!retry)
        throw error
      await Bun.sleep(delay)
      continue
    }

    if (res.status === 304)
      return { status: 304, data: null, headers: res.headers }
    if (res.ok)
      return { status: res.status, data: text ? JSON.parse(text) as T : null, headers: res.headers }

    const hasRetryAfter = res.headers.has('retry-after')
    const retryAfterRaw = res.headers.get('retry-after')?.trim() ?? ''
    const retryAfterSec = retryAfterRaw && /^\d+(?:\.\d+)?$/.test(retryAfterRaw) ? Number(retryAfterRaw) : Number.NaN
    const retryAfterMs = Number.isFinite(retryAfterSec) ? retryAfterSec * 1000 : Number.NaN
    const exhausted = res.headers.get('x-ratelimit-remaining') === '0'
    const transient = [408, 500, 502, 503, 504].includes(res.status)
      || (res.status === 429 && !exhausted && hasRetryAfter && retryAfterMs <= 2000)
    if (retry && transient && (!Number.isFinite(retryAfterMs) || retryAfterMs <= 2000)) {
      await Bun.sleep(Number.isFinite(retryAfterMs) ? Math.max(delay, retryAfterMs) : delay)
      continue
    }
    const limited = res.status === 429
      || (res.status === 403 && (exhausted || hasRetryAfter || /rate limit/i.test(text)))
    throw new GitHubRequestError(res.status, method, path, limited, limited ? parseResetAt(res.headers) : null)
  }
}

function parseResetAt(headers: Headers): string | null {
  const retryAfterRaw = headers.get('retry-after')?.trim()
  if (retryAfterRaw) {
    if (/^\d+(?:\.\d+)?$/.test(retryAfterRaw)) {
      const seconds = Number(retryAfterRaw)
      if (Number.isFinite(seconds) && seconds > 0)
        return new Date(Date.now() + seconds * 1000).toISOString()
    }
    const parsedDate = Date.parse(retryAfterRaw)
    if (Number.isFinite(parsedDate))
      return new Date(parsedDate).toISOString()
  }
  const resetRaw = headers.get('x-ratelimit-reset')?.trim()
  if (resetRaw && /^\d+$/.test(resetRaw)) {
    const epochSec = Number(resetRaw)
    if (Number.isFinite(epochSec) && epochSec > 0)
      return new Date(epochSec * 1000).toISOString()
  }
  return null
}

export class GitHubRequestError extends Error {
  readonly unauthorized: boolean

  /** `limited` is GitHub refusing every request for now, not something wrong with this one. */
  constructor(
    readonly status: number,
    method: string,
    path: string,
    readonly limited = false,
    readonly resetAt: string | null = null,
  ) {
    const unauthorized = status === 401
    super(unauthorized
      ? 'GitHub token expired or revoked. Reconnect your GitHub account in Settings.'
      : limited
        ? (resetAt
            ? `GitHub is refusing requests because its request limit was reached. Try again after ${resetAt}.`
            : 'GitHub is refusing requests because its request limit was reached. Try again within the hour.')
        : `GitHub API ${status} on ${method} ${path}`)
    this.unauthorized = unauthorized
  }

  get rejected(): boolean {
    return this.status >= 400 && this.status < 500 && this.status !== 408
  }
}

interface PageOptions {
  maxPages?: number
  fetcher?: FetchLike
  etag?: string | null
  /** For a newest-first list: stop at rows last updated before this moment. */
  until?: string | null
}

// Follow GitHub's next link by page number, never by an arbitrary URL with our
// credentials attached. A page limit or malformed response is a partial read.
async function pages<T extends { id: number, updated_at?: string }>(
  token: string,
  path: string,
  options: PageOptions,
  size = 100,
): Promise<{ rows: T[], etag: string | null, notModified: boolean, readAt: number }> {
  const rows = new Map<number, T>()
  const until = options.until ? Date.parse(options.until) : Number.NaN
  let etag: string | null = null
  let readAt = Date.now()
  for (let page = 1; ; page++) {
    if (options.maxPages !== undefined && page > options.maxPages)
      throw new Error(`Incomplete GitHub import for ${path}. More pages are available.`)
    const res = await githubRequest<T[]>(
      `${path}${path.includes('?') ? '&' : '?'}per_page=${size}&page=${page}`,
      token,
      {
        fetcher: options.fetcher,
        headers: page === 1 && options.etag ? { 'If-None-Match': options.etag } : undefined,
      },
    )
    if (page === 1 && res.status === 304 && options.etag)
      return { rows: [], etag: options.etag, notModified: true, readAt }
    if (!Array.isArray(res.data))
      throw new Error(`Invalid GitHub page for ${path}`)
    if (page === 1) {
      etag = res.headers.get('etag')
      // GitHub's own clock, which is the one the rows are dated by.
      readAt = Date.parse(res.headers.get('date') ?? '') || readAt
    }
    const count = rows.size
    let reachedKnown = false
    for (const row of res.data) {
      if (!row?.id)
        throw new Error(`Missing GitHub ID for ${path}`)
      if (Date.parse(row.updated_at ?? '') < until) {
        reachedKnown = true
        continue
      }
      if (!rows.has(row.id))
        rows.set(row.id, row)
    }
    const link = res.headers.get('link')
    if (reachedKnown || (link ? !link.includes('rel="next"') : res.data.length < size))
      return { rows: [...rows.values()], etag, notModified: false, readAt }
    if (count === rows.size)
      throw new Error(`GitHub returned a repeated page for ${path}`)
  }
}

/** Verify token and return authenticated GitHub user plus granted OAuth scopes. */
export async function getAuthenticatedUser(
  token: string,
  fetcher?: FetchLike,
): Promise<{ user: GitHubUser, scopes: string }> {
  const res = await githubRequest<GitHubUser>('/user', token, { fetcher })
  if (!res.data?.login || !res.data.id)
    throw new Error('Could not resolve authenticated GitHub account')
  return {
    user: res.data,
    scopes: res.headers.get('x-oauth-scopes') || '',
  }
}

export async function listUserOrgs(token: string, fetcher?: FetchLike): Promise<GitHubOrg[]> {
  return (await pages<GitHubOrg>(token, '/user/orgs', { fetcher })).rows
}

export async function listAccessibleRepos(token: string, options: PageOptions = {}): Promise<GitHubRepository[]> {
  return (await pages<GitHubRepository>(token, '/user/repos?affiliation=owner,collaborator,organization_member&sort=updated&direction=desc', options)).rows
}

export async function listOrgRepos(token: string, org: string, options: PageOptions = {}): Promise<GitHubRepository[]> {
  return (await pages<GitHubRepository>(token, `/orgs/${encodeURIComponent(org)}/repos?type=all&sort=updated&direction=desc`, options)).rows
}

export async function listRepoIssues(
  token: string,
  fullName: string,
  options: PageOptions & { state?: 'open' | 'closed' | 'all', since?: string | null } = {},
): Promise<{ notModified: boolean, etag: string | null, issues: GitHubIssue[], readAt: number }> {
  const qs = new URLSearchParams({ state: options.state ?? 'all', sort: 'updated', direction: 'desc' })
  if (options.since)
    qs.set('since', options.since)
  const { rows, etag, notModified, readAt } = await pages<GitHubIssue>(token, `/repos/${fullName}/issues?${qs}`, options)
  return { issues: rows, etag, notModified, readAt }
}

/**
 * Every comment in a repository updated since a moment, oldest first, a page at a time, so a
 * caller can save its place. Each page starts from the last comment read, because GitHub
 * refuses page numbers deep into a long list.
 */
export async function* repositoryComments(
  token: string,
  fullName: string,
  since: string | null,
  fetcher?: FetchLike,
): AsyncGenerator<GitHubComment[]> {
  let from = since
  let previous = 0
  for (let page = 1; ;) {
    const qs = new URLSearchParams({ sort: 'updated', direction: 'asc', per_page: '100', page: String(page) })
    if (from)
      qs.set('since', from)
    const path = `/repos/${fullName}/issues/comments?${qs}`
    const { data } = await githubRequest<GitHubComment[]>(path, token, { fetcher })
    if (!Array.isArray(data))
      throw new Error(`Invalid GitHub page for ${path}`)
    if (data.length)
      yield data
    if (data.length < 100)
      return
    const { id, updated_at: last } = data[data.length - 1]!
    if (id === previous)
      throw new Error(`GitHub returned a repeated page for ${path}`)
    previous = id
    if (last && last !== from) {
      from = last
      page = 1
    }
    else {
      page++
    }
  }
}

const CHANGES_PER_REQUEST = 50

/**
 * When each repository's issues (and pull requests, if asked) last changed, as milliseconds, with
 * 0 for none. This is one GraphQL request for every 50 repositories, counted apart from the hourly
 * REST limit. A repository GitHub does not answer for is left out.
 */
export async function lastIssueChanges(
  token: string,
  repos: Array<{ id: number, owner: string, name: string }>,
  pullRequests: boolean,
  fetcher?: FetchLike,
): Promise<Map<number, number>> {
  type Latest = { nodes?: Array<{ updatedAt?: string } | null> }
  const latest = '(first: 1, orderBy: { field: UPDATED_AT, direction: DESC }) { nodes { updatedAt } }'
  const changes = new Map<number, number>()
  for (let start = 0; start < repos.length; start += CHANGES_PER_REQUEST) {
    const batch = repos.slice(start, start + CHANGES_PER_REQUEST)
    const names = batch.map((_, i) => `$o${i}: String!, $n${i}: String!`).join(', ')
    const fields = batch.map((_, i) =>
      `r${i}: repository(owner: $o${i}, name: $n${i}) { issues${latest}${pullRequests ? ` pullRequests${latest}` : ''} }`)
    const { data } = await githubRequest<{ data?: Record<string, { issues?: Latest, pullRequests?: Latest } | null> | null }>('/graphql', token, {
      method: 'POST',
      body: {
        query: `query(${names}) { ${fields.join(' ')} }`,
        variables: Object.fromEntries(batch.flatMap((repo, i) => [[`o${i}`, repo.owner], [`n${i}`, repo.name]])),
      },
      fetcher,
    })
    for (const [i, repo] of batch.entries()) {
      const answer = data?.data?.[`r${i}`]
      const lists = pullRequests ? [answer?.issues, answer?.pullRequests] : [answer?.issues]
      if (lists.every(list => Array.isArray(list?.nodes)))
        changes.set(repo.id, Math.max(...lists.map(list => Date.parse(list?.nodes?.[0]?.updatedAt ?? '') || 0)))
    }
  }
  return changes
}

export async function listIssueComments(
  token: string,
  fullName: string,
  issueNumber: number,
  fetcher?: FetchLike,
): Promise<GitHubComment[]> {
  return (await pages<GitHubComment>(token, `/repos/${fullName}/issues/${issueNumber}/comments`, { fetcher }, 50)).rows
}

/** Create a new GitHub Issue in `owner/repo`. */
export async function createGitHubIssue(
  token: string,
  fullName: string,
  payload: { title: string, body?: string | null, labels?: string[], assignees?: string[], milestone?: number | null },
  fetcher?: FetchLike,
): Promise<GitHubIssue> {
  const res = await githubRequest<GitHubIssue>(`/repos/${fullName}/issues`, token, {
    method: 'POST',
    body: {
      title: payload.title,
      body: payload.body ?? '',
      labels: payload.labels && payload.labels.length > 0 ? payload.labels : undefined,
      assignees: payload.assignees && payload.assignees.length > 0 ? payload.assignees : undefined,
      ...(payload.milestone != null ? { milestone: payload.milestone } : {}),
    },
    fetcher,
  })
  if (!res.data?.number || !res.data.id)
    throw new Error(`GitHub did not return an issue number for ${fullName}`)
  return res.data
}

/** Update an existing GitHub Issue (title, body, state, labels). */
export async function updateGitHubIssue(
  token: string,
  fullName: string,
  issueNumber: number,
  payload: { title?: string, body?: string | null, state?: 'open' | 'closed', labels?: string[], assignees?: string[], milestone?: number | null },
  fetcher?: FetchLike,
): Promise<GitHubIssue> {
  const res = await githubRequest<GitHubIssue>(`/repos/${fullName}/issues/${issueNumber}`, token, {
    method: 'PATCH',
    body: payload,
    fetcher,
  })
  if (!res.data?.number || !res.data.id)
    throw new Error(`GitHub did not return updated issue #${issueNumber} for ${fullName}`)
  return res.data
}

/** Create or update a GitHub repository milestone (used for Cycle ↔ Milestone sync). */
export async function syncGitHubMilestone(
  token: string,
  fullName: string,
  payload: { number?: number | null, title: string, description?: string | null, due_on?: string | null, state?: 'open' | 'closed' },
  fetcher?: FetchLike,
): Promise<{ number: number, title: string, state: string }> {
  const path = payload.number
    ? `/repos/${fullName}/milestones/${payload.number}`
    : `/repos/${fullName}/milestones`
  const method = payload.number ? 'PATCH' : 'POST'
  const res = await githubRequest<{ number: number, title: string, state: string }>(path, token, {
    method,
    body: {
      title: payload.title,
      ...(payload.description != null ? { description: payload.description } : {}),
      ...(payload.due_on ? { due_on: `${payload.due_on.slice(0, 10)}T23:59:59Z` } : {}),
      ...(payload.state ? { state: payload.state } : {}),
    },
    fetcher,
  })
  if (!res.data?.number)
    throw new Error(`GitHub did not return milestone number for ${fullName}`)
  return res.data
}

/** Post a new comment on a GitHub Issue. */
export async function createGitHubComment(
  token: string,
  fullName: string,
  issueNumber: number,
  body: string,
  fetcher?: FetchLike,
): Promise<GitHubComment> {
  const res = await githubRequest<GitHubComment>(
    `/repos/${fullName}/issues/${issueNumber}/comments`,
    token,
    {
      method: 'POST',
      body: { body },
      fetcher,
    },
  )
  if (!res.data?.id)
    throw new Error(`GitHub did not return comment id for ${fullName}#${issueNumber}`)
  return res.data
}

/** Update an existing comment on a GitHub Issue. */
export async function updateGitHubComment(
  token: string,
  fullName: string,
  commentId: string | number,
  body: string,
  fetcher?: FetchLike,
): Promise<GitHubComment> {
  const res = await githubRequest<GitHubComment>(
    `/repos/${fullName}/issues/comments/${commentId}`,
    token,
    {
      method: 'PATCH',
      body: { body },
      fetcher,
    },
  )
  if (!res.data?.id)
    throw new Error(`GitHub did not return updated comment ${commentId} for ${fullName}`)
  return res.data
}

/** Verify an inbound GitHub `X-Hub-Signature-256` webhook signature using timing-safe comparison. */
export function verifyGitHubWebhookSignature(
  secret: string,
  rawBody: string | Uint8Array,
  signatureHeader: string | null | undefined,
): boolean {
  if (!secret || !signatureHeader || !/^sha256=[a-f0-9]{64}$/i.test(signatureHeader))
    return false
  const expected = createHmac('sha256', secret).update(rawBody).digest('hex')
  const provided = signatureHeader.replace(/^sha256=/i, '').trim()
  if (provided.length !== expected.length)
    return false
  try {
    return timingSafeEqual(Buffer.from(provided, 'hex'), Buffer.from(expected, 'hex'))
  }
  catch {
    return false
  }
}
