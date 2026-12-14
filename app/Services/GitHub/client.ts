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
  pull_request?: Record<string, unknown>
  comments: number
  created_at: string
  updated_at: string
  closed_at: string | null
}

export interface GitHubComment {
  id: number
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
  const url = path.startsWith('http') ? path : `${GITHUB_API_BASE}${path}`
  const headers = authHeaders(token, options.headers)
  if (options.body !== undefined)
    headers['Content-Type'] = 'application/json'

  const res = await fetcher(url, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  })

  if (res.status === 304)
    return { status: 304, data: null, headers: res.headers }

  const text = await res.text()
  let parsed: any = null
  if (text) {
    try {
      parsed = JSON.parse(text)
    }
    catch {
      parsed = { message: text }
    }
  }

  if (!res.ok) {
    const detail = parsed?.message ? `: ${parsed.message}` : ''
    throw new Error(`GitHub API ${res.status} on ${options.method ?? 'GET'} ${path}${detail}`)
  }

  return { status: res.status, data: parsed as T, headers: res.headers }
}

/** Verify token and return authenticated GitHub user plus granted OAuth scopes. */
export async function getAuthenticatedUser(
  token: string,
  fetcher?: FetchLike,
): Promise<{ user: GitHubUser, scopes: string }> {
  const res = await githubRequest<GitHubUser>('/user', token, { fetcher })
  if (!res.data?.login)
    throw new Error('Could not resolve authenticated GitHub account')
  return {
    user: res.data,
    scopes: res.headers.get('x-oauth-scopes') || '',
  }
}

/** List organizations accessible to the authenticated GitHub user. */
export async function listUserOrgs(token: string, fetcher?: FetchLike): Promise<GitHubOrg[]> {
  const res = await githubRequest<GitHubOrg[]>('/user/orgs?per_page=100', token, { fetcher })
  return Array.isArray(res.data) ? res.data : []
}

/** List accessible personal and organization repositories (paginated up to maxPages). */
export async function listAccessibleRepos(
  token: string,
  options: { maxPages?: number, fetcher?: FetchLike } = {},
): Promise<GitHubRepository[]> {
  const maxPages = Math.max(1, Math.min(10, options.maxPages ?? 5))
  const repos: GitHubRepository[] = []

  for (let page = 1; page <= maxPages; page++) {
    const res = await githubRequest<GitHubRepository[]>(
      `/user/repos?affiliation=owner,collaborator,organization_member&sort=updated&direction=desc&per_page=100&page=${page}`,
      token,
      { fetcher: options.fetcher },
    )
    const batch = Array.isArray(res.data) ? res.data : []
    repos.push(...batch)
    if (batch.length < 100)
      break
  }

  return repos
}

/** List all repositories for a specific GitHub organization (paginated up to maxPages). */
export async function listOrgRepos(
  token: string,
  org: string,
  options: { maxPages?: number, fetcher?: FetchLike } = {},
): Promise<GitHubRepository[]> {
  const maxPages = Math.max(1, Math.min(10, options.maxPages ?? 5))
  const repos: GitHubRepository[] = []

  for (let page = 1; page <= maxPages; page++) {
    const res = await githubRequest<GitHubRepository[]>(
      `/orgs/${encodeURIComponent(org)}/repos?type=all&sort=updated&direction=desc&per_page=100&page=${page}`,
      token,
      { fetcher: options.fetcher },
    )
    const batch = Array.isArray(res.data) ? res.data : []
    repos.push(...batch)
    if (batch.length < 100)
      break
  }

  return repos
}

/** Fetch issues for a repository with optional ETag conditional caching and `since` cursor. */
export async function listRepoIssues(
  token: string,
  fullName: string,
  options: {
    state?: 'open' | 'closed' | 'all'
    since?: string | null
    etag?: string | null
    maxPages?: number
    fetcher?: FetchLike
  } = {},
): Promise<{ notModified: boolean, etag: string | null, issues: GitHubIssue[] }> {
  const state = options.state ?? 'all'
  const maxPages = Math.max(1, Math.min(5, options.maxPages ?? 3))
  const issues: GitHubIssue[] = []
  let latestEtag: string | null = options.etag ?? null

  for (let page = 1; page <= maxPages; page++) {
    const qs = new URLSearchParams({
      state,
      sort: 'updated',
      direction: 'desc',
      per_page: '100',
      page: String(page),
    })
    if (options.since)
      qs.set('since', options.since)

    const extraHeaders: Record<string, string> = {}
    if (page === 1 && options.etag)
      extraHeaders['If-None-Match'] = options.etag

    const res = await githubRequest<GitHubIssue[]>(
      `/repos/${fullName}/issues?${qs.toString()}`,
      token,
      { headers: extraHeaders, fetcher: options.fetcher },
    )

    if (res.status === 304)
      return { notModified: true, etag: latestEtag, issues: [] }

    if (page === 1)
      latestEtag = res.headers.get('etag') || latestEtag

    const batch = Array.isArray(res.data) ? res.data : []
    issues.push(...batch)
    if (batch.length < 100)
      break
  }

  return { notModified: false, etag: latestEtag, issues }
}

/** Fetch comments for a GitHub issue. */
export async function listIssueComments(
  token: string,
  fullName: string,
  issueNumber: number,
  fetcher?: FetchLike,
): Promise<GitHubComment[]> {
  const res = await githubRequest<GitHubComment[]>(
    `/repos/${fullName}/issues/${issueNumber}/comments?per_page=50`,
    token,
    { fetcher },
  )
  return Array.isArray(res.data) ? res.data : []
}

/** Create a new GitHub Issue in `owner/repo`. */
export async function createGitHubIssue(
  token: string,
  fullName: string,
  payload: { title: string, body?: string | null, labels?: string[] },
  fetcher?: FetchLike,
): Promise<GitHubIssue> {
  const res = await githubRequest<GitHubIssue>(`/repos/${fullName}/issues`, token, {
    method: 'POST',
    body: {
      title: payload.title,
      body: payload.body ?? '',
      labels: payload.labels && payload.labels.length > 0 ? payload.labels : undefined,
    },
    fetcher,
  })
  if (!res.data?.number)
    throw new Error(`GitHub did not return an issue number for ${fullName}`)
  return res.data
}

/** Update an existing GitHub Issue (title, body, state, labels). */
export async function updateGitHubIssue(
  token: string,
  fullName: string,
  issueNumber: number,
  payload: { title?: string, body?: string | null, state?: 'open' | 'closed', labels?: string[] },
  fetcher?: FetchLike,
): Promise<GitHubIssue> {
  const res = await githubRequest<GitHubIssue>(`/repos/${fullName}/issues/${issueNumber}`, token, {
    method: 'PATCH',
    body: payload,
    fetcher,
  })
  if (!res.data?.number)
    throw new Error(`GitHub did not return updated issue #${issueNumber} for ${fullName}`)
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

/** Verify an inbound GitHub `X-Hub-Signature-256` webhook signature using timing-safe comparison. */
export function verifyGitHubWebhookSignature(
  secret: string,
  rawBody: string,
  signatureHeader: string | null | undefined,
): boolean {
  if (!secret || !signatureHeader)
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
