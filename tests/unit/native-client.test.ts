import { describe, expect, it } from 'bun:test'
import {
  confirmNativeAction,
  getLaunchAtLogin,
  purgeLegacyLocalStorageDuplicates,
  setLaunchAtLogin,
  setNativeAppMenus,
  writeCraftStorage,
} from '../../resources/native/desktop-sync'
import {
  activeProfile,
  bulkUpdateCards,
  cancelProfileRequests,
  createTeamWorkspace,
  ensureMemberPersonalBoard,
  fetchBoard,
  fetchTeamBoards,
  loadCachedBoard,
  previewWorkspaceTransfer,
  subscribeWorkspaceStream,
  profileScope,
  syncGitHub,
  transferPersonalBoard,
  updateCard,
  fetchWorkspace,
  loadProfiles,
  onProfileChange,
  updateProfileBoardId,
  removeProfile,
  saveProfiles,
  selectProfile,
  buildBoardDigestMarkdown,
  buildCardAiPrompt,
  buildTeamRoster,
  cardBelongsToMember,
  cardEditPatch,
  parseStoryPoints,
  boardCardCount,
  compactBoardForCache,
  computeBoardHealthScore,
  computeSprintProgress,
  filterCards,
  formatCount,
  maskToken,
  matchMemberPersonalBoard,
  memberInitials,
  normalizeAvatarUrl,
  normalizeBaseUrl,
  parseDeepLink,
  priorityToneOnDark,
  readEventText,
  readDraggedCardId,
  assignmentFor,
  formatSyncResult,
  selectSprint,
  signInWithCredentials,
  registerAccount,
  resolveMemberAvatar,
  sortCards,
} from '../../resources/native/projectshq-client'
import type { BoardSnapshot, ProjectsCard, ProjectsColumn, ProjectsSprint } from '../../resources/native/projectshq-client'

const sampleColumns: ProjectsColumn[] = [
  { id: 1, board_id: 1, name: 'Todo', slug: 'todo', position: 0, github_state_mapping: 'open' },
  { id: 2, board_id: 1, name: 'In Progress', slug: 'in-progress', position: 1, wip_limit: 2, github_state_mapping: 'open' },
  { id: 3, board_id: 1, name: 'Done', slug: 'done', position: 2, github_state_mapping: 'closed' },
]

const sampleCards: ProjectsCard[] = [
  {
    id: 10,
    board_id: 1,
    column_id: 1,
    sprint_id: 5,
    card_key: 'PHQ-10',
    title: 'Fix OAuth refresh race condition',
    priority: 'urgent',
    card_type: 'bug',
    story_points: 5,
    position: 2,
    github_repo: 'hqorgs/projectshq',
    github_issue_number: 42,
    github_url: 'https://github.com/hqorgs/projectshq/issues/42',
    updated_at: '2026-12-13T10:00:00.000Z',
  },
  {
    id: 11,
    board_id: 1,
    column_id: 3,
    sprint_id: 5,
    card_key: 'PHQ-11',
    title: 'Add TestFlight release automation',
    priority: 'high',
    card_type: 'feature',
    story_points: 8,
    position: 0,
    updated_at: '2026-12-13T12:00:00.000Z',
  },
  {
    id: 12,
    board_id: 1,
    column_id: 2,
    sprint_id: null,
    card_key: 'PHQ-12',
    title: 'Polish empty board state',
    priority: 'low',
    card_type: 'chore',
    story_points: 2,
    position: 1,
    updated_at: '2026-12-13T09:00:00.000Z',
  },
]

const sampleSprint: ProjectsSprint = {
  id: 5,
  board_id: 1,
  name: 'Sprint 1',
  goal: 'Ship native macOS & iOS 1.0.0',
  status: 'active',
}

describe('ProjectsHQ native client helpers', () => {
  it('filters cards with smart query tokens and structured filters', () => {
    expect(filterCards(sampleCards, { query: 'is:github' }).map(c => c.id)).toEqual([10])
    expect(filterCards(sampleCards, { query: 'is:local' }).map(c => c.id)).toEqual([11, 12])
    expect(filterCards(sampleCards, { query: 'priority:urgent type:bug' }).map(c => c.id)).toEqual([10])
    expect(filterCards(sampleCards, { query: '#42' }).map(c => c.id)).toEqual([10])
    expect(filterCards(sampleCards, { sprintId: 'backlog' }).map(c => c.id)).toEqual([12])
    expect(filterCards(sampleCards, { columnId: 3 }).map(c => c.id)).toEqual([11])
  })

  it('sorts cards by priority, points, updated, and board position', () => {
    expect(sortCards(sampleCards, 'priority').map(c => c.id)).toEqual([10, 11, 12])
    expect(sortCards(sampleCards, 'points').map(c => c.id)).toEqual([11, 10, 12])
    expect(sortCards(sampleCards, 'updated').map(c => c.id)).toEqual([11, 10, 12])
    expect(sortCards(sampleCards, 'position').map(c => c.id)).toEqual([11, 12, 10])
  })

  it('computes board health score and sprint progress accurately', () => {
    expect(computeBoardHealthScore({ totalCards: 0, doneCards: 0, urgentOpen: 0 }).score).toBe(100)
    const stressed = computeBoardHealthScore({ totalCards: 10, doneCards: 1, urgentOpen: 4, wipOverages: 2 })
    expect(stressed.score).toBeLessThan(60)
    expect(stressed.label).toBe('AT RISK')

    const progress = computeSprintProgress(sampleSprint, sampleCards, sampleColumns)
    expect(progress.totalCards).toBe(2)
    expect(progress.doneCards).toBe(1)
    expect(progress.totalPoints).toBe(13)
    expect(progress.donePoints).toBe(8)
    expect(progress.pct).toBe(62)
  })

  it('builds Markdown digests and AI implementation prompts without em-dashes', () => {
    const digest = buildBoardDigestMarkdown({
      boardName: 'Core Product',
      columns: sampleColumns,
      cards: sampleCards,
      baseUrl: 'https://projectshq.org/',
    })
    expect(digest).toContain('# Core Product - Board Digest')
    expect(digest).toContain('| PHQ-10 |')
    expect(digest).toContain('[#42](https://github.com/hqorgs/projectshq/issues/42)')
    expect(digest).not.toContain('\u2014')

    const prompt = buildCardAiPrompt({
      card: sampleCards[0]!,
      boardName: 'Core Product',
      columnName: 'Todo',
      sprintName: 'Sprint 1',
      checklists: [{ id: 1, card_id: 10, title: 'Add regression test', is_completed: false, position: 0 }],
      comments: [{ id: 1, card_id: 10, author_name: 'Chris', body: 'Repros on refresh', created_at: null }],
    })
    expect(prompt).toContain('PHQ-10: Fix OAuth refresh race condition')
    expect(prompt).toContain('hqorgs/projectshq#42')
    expect(prompt).toContain('- [ ] Add regression test')
    expect(prompt).toContain('Repros on refresh')
    expect(prompt).not.toContain('\u2014')
  })

  it('normalizes URLs, masks tokens, formats counts, and extracts native input text', () => {
    expect(normalizeBaseUrl('projectshq.org/')).toBe('https://projectshq.org')
    expect(normalizeBaseUrl('http://localhost:3570///')).toBe('http://localhost:3570')
    expect(maskToken('phq_secret_token_12345')).toBe('phq_se...2345')
    expect(formatCount(1250)).toBe('1.3k')
    expect(readEventText({ detail: { value: 'hello' } })).toBe('hello')
    expect(readEventText({ nativeEvent: { text: 'ios' } })).toBe('ios')
  })

  it('compacts oversized board snapshots for fast NSUserDefaults caching', () => {
    const hugeDesc = 'A'.repeat(4000)
    const manyCards: ProjectsCard[] = Array.from({ length: 400 }, (_, i) => ({
      ...sampleCards[0]!,
      id: 1000 + i,
      card_key: `PHQ-${1000 + i}`,
      title: `Card ${i}`,
      description: hugeDesc,
    }))
    const snapshot: BoardSnapshot = {
      board: { id: 21, workspace_id: 1, name: 'Big Board', slug: 'big', key_prefix: 'BIG' },
      columns: sampleColumns,
      cards: manyCards,
      sprints: [sampleSprint],
      fetchedAt: '12:00',
    }
    const compact = compactBoardForCache(snapshot)
    // What a window can show of the column, and how many cards the column really holds.
    expect(compact.cards.length).toBe(40)
    expect(compact.columnCounts).toEqual({ [sampleCards[0]!.column_id]: 400 })
    expect(boardCardCount(compact)).toBe(400)
    // Saving the saved copy again does not mistake it for the whole board.
    expect(compactBoardForCache(compact).columnCounts).toEqual(compact.columnCounts!)
    const small = compactBoardForCache({ ...snapshot, cards: manyCards.slice(0, 3) })
    expect(small.columnCounts).toBeUndefined()
    expect(boardCardCount(small)).toBe(3)
    expect((compact.cards[0]?.description || '').length).toBeLessThanOrEqual(160)
    expect(JSON.stringify(compact).length).toBeLessThan(JSON.stringify(snapshot).length / 10)
  })

  it('parses projectshq:// deep links and returns high-contrast dark priority tones', () => {
    expect(parseDeepLink('projectshq://board/21')).toEqual({ kind: 'board', boardId: 21 })
    expect(parseDeepLink('projectshq://card/42')).toEqual({ kind: 'card', cardId: 42 })
    expect(parseDeepLink('projectshq://section/github')).toEqual({ kind: 'section', section: 'github' })
    expect(parseDeepLink('projectshq://team')).toEqual({ kind: 'section', section: 'team' })
    expect(parseDeepLink('projectshq://team/7')).toEqual({ kind: 'member', memberUserId: 7 })
    expect(parseDeepLink('projectshq://settings/sync')).toEqual({ kind: 'settings', pane: 'sync' })
    expect(parseDeepLink('not a url')).toBeNull()

    expect(priorityToneOnDark('urgent').fg).toBe('#ffffff')
    expect(priorityToneOnDark('high').label).toBe('High')
    expect(priorityToneOnDark('medium').label).toBe('Medium')
    expect(priorityToneOnDark('low').label).toBe('Low')
  })

  it('avoids duplicate localStorage writes when craft.storage is present and normalizes desktop menus & launchAtLogin', async () => {
    const g = globalThis as Record<string, any>
    const prevCraft = g.craft
    const prevLocal = g.localStorage
    const craftStore = new Map<string, string>()
    const localStore = new Map<string, string>([
      ['projectshq.native.cache.v1.board.old.21', 'legacy-duplicate'],
      ['other.app.key', 'keep-me'],
    ])
    let lastMenus: any[] = []
    let launchEnabled = false

    g.localStorage = {
      get length() { return localStore.size },
      key: (i: number) => Array.from(localStore.keys())[i] ?? null,
      getItem: (k: string) => localStore.get(k) ?? null,
      setItem: (k: string, v: string) => localStore.set(k, v),
      removeItem: (k: string) => localStore.delete(k),
    }
    g.craft = {
      storage: {
        getSync: (k: string) => craftStore.get(k) ?? null,
        setSync: (k: string, v: string) => craftStore.set(k, v),
        remove: (k: string) => craftStore.delete(k),
      },
      desktop: {
        setMenus: (menus: any[]) => { lastMenus = menus },
        launchAtLogin: {
          get: async () => ({ enabled: launchEnabled }),
          set: async (next: boolean) => {
            launchEnabled = next
            return { enabled: launchEnabled }
          },
        },
      },
    }

    try {
      writeCraftStorage('projectshq.native.test', 'value-1')
      expect(craftStore.get('projectshq.native.test')).toBe('value-1')
      expect(localStore.has('projectshq.native.test')).toBe(false)

      purgeLegacyLocalStorageDuplicates()
      expect(localStore.has('projectshq.native.cache.v1.board.old.21')).toBe(false)
      expect(localStore.get('other.app.key')).toBe('keep-me')

      setNativeAppMenus([{ label: 'Go', items: [{ id: 'refresh', label: 'Refresh', shortcut: 'cmd+r' }] }])
      expect(lastMenus[0]?.label).toBe('Go')

      expect(await getLaunchAtLogin()).toBe(false)
      expect(await setLaunchAtLogin(true)).toBe(true)
      expect(await getLaunchAtLogin()).toBe(true)
    }
    finally {
      g.craft = prevCraft
      g.localStorage = prevLocal
    }
  })

  it('builds team member rosters, matches personal boards, and assigns cards cleanly', () => {
    expect(memberInitials('Chris Breuer')).toBe('CB')
    expect(memberInitials('Avery')).toBe('AV')

    const roster = buildTeamRoster({
      user: { id: 1, name: 'Chris Breuer', email: 'chris@stacksjs.org' },
      workspace: { id: 1, name: 'Stacks', slug: 'stacks' },
      team: {
        id: 1,
        name: 'Stacks',
        role: 'owner',
        memberCount: 2,
        members: [
          { id: 1, user_id: 1, name: 'Chris Breuer', email: 'chris@stacksjs.org', role: 'owner', status: 'active' },
          { id: 2, user_id: 2, name: 'Avery Chen', email: 'avery@stacksjs.org', role: 'member', status: 'active' },
        ],
      },
      boards: [],
      activities: [],
      stats: { totalCards: 0, doneCards: 0, openCards: 0, inProgressCards: 0, urgentOpen: 0, githubSyncedCards: 0, syncedReposCount: 0, totalReposCount: 0 },
      priorityBreakdown: [],
      github: { connected: false, repos: [] },
      fetchedAt: '12:00',
    })
    expect(roster.length).toBe(2)

    const matched = matchMemberPersonalBoard(roster[0]!, [
      { id: 10, workspace_id: 1, name: 'BugHQ', slug: 'bughq', key_prefix: 'BUG' },
      { id: 11, workspace_id: 1, name: 'Chris Breuer\'s Board', slug: 'member-1', key_prefix: 'CHRI' },
    ])
    expect(matched?.id).toBe(11)

    expect(cardBelongsToMember({ ...sampleCards[0]!, assignee_name: 'Chris Breuer' }, roster[0]!, null)).toBe(false)
    expect(cardBelongsToMember({ ...sampleCards[0]!, assignee_user_id: 1, assignee_name: 'Former name' }, roster[0]!, null)).toBe(true)
    expect(matchMemberPersonalBoard({ ...roster[0]!, user_id: 2 }, [matched!])).toBeNull()
    expect(cardBelongsToMember({ ...sampleCards[0]!, board_id: 11, assignee_name: null }, roster[0]!, 11)).toBe(true)
    expect(cardBelongsToMember({ ...sampleCards[0]!, assignee_name: 'Avery Chen' }, roster[0]!, null)).toBe(false)
  })

  it('normalizes GitHub avatar URLs and resolves team member avatars across sources', () => {
    expect(normalizeAvatarUrl('https://avatars.githubusercontent.com/u/6228425?v=4')).toBe('https://avatars.githubusercontent.com/u/6228425?v=4&s=96')
    expect(normalizeAvatarUrl('https://avatars.githubusercontent.com/u/6228425?v=4&s=64')).toBe('https://avatars.githubusercontent.com/u/6228425?v=4&s=64')
    expect(normalizeAvatarUrl('not-a-url')).toBe('')

    const ws = {
      user: { id: 1, name: 'Chris Breuer', email: 'chris@stacksjs.com', avatar: null },
      workspace: { id: 1, name: 'Stacks', slug: 'stacks' },
      boards: [],
      activities: [],
      stats: { totalCards: 0, doneCards: 0, openCards: 0, inProgressCards: 0, urgentOpen: 0, githubSyncedCards: 0, syncedReposCount: 0, totalReposCount: 0 },
      priorityBreakdown: [],
      github: { connected: true, account_login: 'chrisbbreuer', account_avatar: 'https://avatars.githubusercontent.com/u/6228425?v=4', repos: [] },
      fetchedAt: '12:00',
    }

    // Current user falls back to connected GitHub avatar
    expect(resolveMemberAvatar({ user_id: 1, name: 'Chris Breuer', email: 'chris@stacksjs.com' }, ws)).toBe('https://avatars.githubusercontent.com/u/6228425?v=4&s=96')
    // Direct member.avatar wins
    expect(resolveMemberAvatar({ user_id: 2, name: 'Glenn Michael Torregosa', email: 'glenn@stacksjs.com', avatar: 'https://avatars.githubusercontent.com/u/29087513?v=4' }, ws)).toBe('https://avatars.githubusercontent.com/u/29087513?v=4&s=96')
    // Cached avatar map resolves cleanly
    expect(resolveMemberAvatar({ user_id: 2, name: 'Glenn Michael Torregosa', email: 'glenn@stacksjs.com' }, ws, [], { '2': 'https://avatars.githubusercontent.com/u/29087513?v=4&s=96' })).toBe('https://avatars.githubusercontent.com/u/29087513?v=4&s=96')
    // Card assignee_avatar fallback resolves cleanly
    expect(resolveMemberAvatar({ user_id: 2, name: 'Glenn Michael Torregosa', email: 'glenn@stacksjs.com' }, ws, [{ ...sampleCards[0]!, assignee_user_id: 2, assignee_name: 'Glenn Michael Torregosa', assignee_avatar: 'https://avatars.githubusercontent.com/u/29087513?v=4' }])).toBe('https://avatars.githubusercontent.com/u/29087513?v=4&s=96')
  })
})

it('requires a literal acceptance before a destructive action', async () => {
  const g = globalThis as Record<string, unknown>
  const previous = g.craft
  const ask = () => confirmNativeAction({ title: 'Delete?', message: 'Permanent', destructive: true })
  try {
    g.craft = {}
    expect(await ask()).toBe(false)
    g.craft = { dialog: { confirm: async () => { throw new Error('Unavailable') } } }
    expect(await ask()).toBe(false)
    g.craft = { dialog: { confirm: () => ({ confirmed: false }) } }
    expect(await ask()).toBe(false)
    g.craft = { dialog: { confirm: () => true } }
    expect(await ask()).toBe(true)
  }
  finally {
    g.craft = previous
  }
})

it('cannot patch from a preview or wrong card, and preserves unedited long descriptions', () => {
  const draft = { title: 'Updated', description: 'a'.repeat(1000), points: '0' }
  const detail = { ...sampleCards[0]!, revision: 3, description: draft.description }
  expect(cardEditPatch(10, null, draft)).toBeNull()
  expect(cardEditPatch(11, detail, draft)).toBeNull()
  expect(cardEditPatch(10, detail, draft)).toEqual({ revision: 3, title: 'Updated', story_points: 0 })
  expect(parseStoryPoints('0')).toBe(0)
  expect(parseStoryPoints('')).toBeNull()
  expect(() => parseStoryPoints('bad')).toThrow()
})

it('parses column and member drops including assignment and unassignment', () => {
  expect(readDraggedCardId({ data: '12' }, 11)).toBe(12)
  expect(readDraggedCardId({ dragData: '10' }, null)).toBe(10)
  expect(readDraggedCardId({}, 11)).toBe(11)
  expect(readDraggedCardId('1.2', null)).toBeNull()
  expect(assignmentFor({ user_id: 3, name: 'Alex' })).toEqual({ assignee_user_id: 3, assignee_name: 'Alex' })
  expect(assignmentFor(null)).toEqual({ assignee_user_id: null, assignee_name: null })
})

it('selects any sprint and uses points, card fallback and frozen completion history', () => {
  const planned = { ...sampleSprint, id: 9, status: 'planned' }
  expect(selectSprint([sampleSprint, planned], 9)).toBe(planned)
  expect(selectSprint([sampleSprint], 9)).toBe(sampleSprint)
  const cards = sampleCards.map(c => ({ ...c, story_points: null }))
  expect(computeSprintProgress(sampleSprint, cards, sampleColumns).pct).toBe(50)
  expect(computeSprintProgress(sampleSprint, [], sampleColumns).pct).toBe(0)
  expect(computeSprintProgress(sampleSprint, [cards[1]!], sampleColumns).pct).toBe(100)
  const completed = { ...sampleSprint, status: 'completed', committed_points: 10, delivered_points: 1, committed_cards: 2, delivered_cards: 1 }
  expect(computeSprintProgress(completed, [], sampleColumns).pct).toBe(10)
})

it('stores both tokens securely and cannot restore a signed-out profile through refresh', async () => {
  const g = globalThis as Record<string, unknown>
  const previous = { craft: g.craft, fetch: g.fetch }
  const secure = new Map<string, string>()
  const storage = new Map<string, string>()
  const first = { id: 'a', name: 'A', url: 'https://a.test', email: 'a@example.test', createdAt: '', token: 'secret-access', refreshToken: 'secret-refresh' }
  const second = { ...first, id: 'b', email: 'b@example.test' }
  let allowRefresh: () => void = () => {}
  const refresh = new Promise<void>((resolve) => { allowRefresh = resolve })
  let attempts = 0
  try {
    g.craft = {
      capabilities: { secureStorage: true },
      storage: { getSync: (key: string) => storage.get(key), setSync: (key: string, value: string) => storage.set(key, value), keys: () => [...storage.keys()] },
      secureStorage: {
        getSync: (key: string) => secure.get(key),
        async set(key: string, value: string) {
          await Promise.resolve()
          secure.set(key, value)
          return true
        },
        remove: (key: string) => secure.delete(key),
      },
    }
    const key = 'projectshq.native.profiles.v1'
    storage.set(key, JSON.stringify({ activeId: first.id, profiles: [first] }))
    expect(activeProfile()?.token).toBe(first.token)
    expect(storage.get(key)).not.toContain('secret-')
    updateProfileBoardId(first.id, 7)
    await Bun.sleep(0)
    expect(activeProfile()?.secretRef).toBeTruthy()
    expect(activeProfile()?.activeBoardId).toBe(7)
    expect(activeProfile()?.refreshToken).toBe(first.refreshToken)
    removeProfile(first.id)
    storage.set(key, JSON.stringify({ activeId: first.id, profiles: [first] }))
    expect(activeProfile()?.token).toBe(first.token)
    removeProfile(first.id)
    await Bun.sleep(0)
    expect(activeProfile()).toBeNull()
    expect(secure.size).toBe(0)
    await saveProfiles({ activeId: 'a', profiles: [first, second] })
    expect([...storage.values()].join('')).not.toContain('secret-')
    expect(activeProfile()?.refreshToken).toBe('secret-refresh')
    const boards: number[] = []
    const stop = onProfileChange(() => boards.push(activeProfile()!.activeBoardId!))
    updateProfileBoardId('a', 13)
    updateProfileBoardId('a', 13)
    stop()
    expect(boards).toEqual([13])
    g.fetch = async (url: string) => {
      if (url.endsWith('/api/v1/summary'))
        return Response.json({}, { status: 404 })
      if (url.endsWith('/auth/refresh')) {
        attempts++
        await refresh
        return Response.json({ access_token: 'new-secret' })
      }
      return Response.json({}, { status: 401 })
    }
    const pending = Promise.allSettled([fetchWorkspace(first), fetchWorkspace(first)])
    await Bun.sleep(5)
    selectProfile('b')
    removeProfile('a')
    allowRefresh()
    await pending
    expect(attempts).toBe(1)
    expect(activeProfile()?.id).toBe('b')
    expect(loadProfiles().profiles.map(p => p.id)).toEqual(['b'])
    g.craft = { ...(g.craft as object), capabilities: {} }
    await saveProfiles({ activeId: 'b', profiles: [second] })
    expect(activeProfile()?.sessionOnly).toBe(true)
    expect([...storage.values()].join('')).not.toContain('secret-')
    removeProfile('b')
  }
  finally {
    Object.assign(g, previous)
  }
})

const testProfile = { id: 'native-test', name: 'Native', url: 'https://native.test', email: 'native@example.test', createdAt: '', token: 'access' }

it('deduplicates and chunks bulk writes, keeping failed cards selected for retry', async () => {
  const g = globalThis as Record<string, unknown>
  const original = g.fetch
  const batches: number[][] = []
  try {
    g.fetch = async (url: string, options: RequestInit) => {
      expect(url).toBe('https://native.test/api/cards/bulk')
      const { ids } = JSON.parse(String(options.body)) as { ids: number[] }
      batches.push(ids)
      return Response.json({ updated: ids.length, changedIds: ids.length > 1 ? ids : [], skippedIds: ids.length > 1 ? [] : ids, errors: ids.length > 1 ? [] : ['GitHub offline'] })
    }
    const ids = Array.from({ length: 101 }, (_, i) => i + 1)
    const result = await bulkUpdateCards(testProfile, { card_ids: [...ids, 2], column_id: 4 })
    expect(batches.map(batch => batch.length)).toEqual([100, 1])
    expect(result).toMatchObject({ ok: false, updated: 100, skippedIds: [101], errors: ['GitHub offline'] })
  }
  finally {
    g.fetch = original
  }
})

it('provisions only through POST and never creates a generic board after a failed response', async () => {
  const g = globalThis as Record<string, unknown>
  const original = g.fetch
  const calls: string[] = []
  try {
    g.fetch = async (url: string, options: RequestInit) => {
      calls.push(`${options.method} ${new URL(url).pathname}`)
      return url.endsWith('/team/boards') ? Response.json({ members: [] }) : Response.json({ error: 'Timed out' }, { status: 504 })
    }
    await fetchTeamBoards(testProfile)
    await fetchTeamBoards(testProfile, true)
    await expect(ensureMemberPersonalBoard(testProfile, { user_id: 4, name: 'Alex', email: 'alex@example.test' })).rejects.toThrow('Timed out')
    expect(calls).toEqual(['GET /api/team/boards', 'POST /api/team/boards', 'POST /api/team/members/4/board'])
  }
  finally {
    g.fetch = original
  }
})

it('round trips native GitHub edit overrides and reports per-repo and aggregate sync data', async () => {
  const g = globalThis as Record<string, unknown>
  const original = g.fetch
  const edits: unknown[] = []
  try {
    g.fetch = async (url: string, options: RequestInit) => {
      const body = JSON.parse(String(options.body))
      if (url.endsWith('/sync')) {
        const counts = { checked: 5, created: 1, updated: 2, skipped: 1, failed: 1, changed: 3, errors: ['org/repo timed out'], commentsSynced: 0 }
        return Response.json(body.repo_id ? { ok: true, result: { ...counts, repo: 'org/repo', boardId: 1, notModified: false } } : { ok: true, ...counts, reposSynced: 1, results: [] })
      }
      edits.push(body)
      return Response.json({ card: sampleCards[0] })
    }
    await updateCard(testProfile, 10, { revision: 2, skip_github_push: false })
    await updateCard(testProfile, 10, { revision: 3, skip_github_push: true })
    await updateCard(testProfile, 10, { revision: 4 })
    expect(edits).toEqual([{ revision: 2, skip_github_push: false }, { revision: 3, skip_github_push: true }, { revision: 4 }])
    expect(formatSyncResult(await syncGitHub(testProfile, { repo_id: 1 }))).toContain('org/repo. 1 created, 2 updated')
    expect(formatSyncResult(await syncGitHub(testProfile))).toContain('org/repo timed out')
  }
  finally {
    g.fetch = original
  }
})

it('scopes caches to server, profile and board and ignores late responses after cancellation', async () => {
  const g = globalThis as Record<string, unknown>
  const previous = { craft: g.craft, fetch: g.fetch }
  const storage = new Map<string, string>()
  const other = { ...testProfile, url: 'https://another.test' }
  try {
    g.craft = { storage: { getSync: (key: string) => storage.get(key), setSync: (key: string, value: string) => storage.set(key, value) } }
    g.fetch = async () => Response.json({
      board: { id: 1, workspace_id: 2, slug: 'board', name: 'Board', key_prefix: 'PHQ', color: '#321abc', default_view: 'list' },
      cards: [{ ...sampleCards[0], revision: 5, assignee_user_id: 77, checklist_total: 2, comment_count: 2 }],
      columns: sampleColumns,
      sprints: [],
    })
    await fetchBoard(testProfile, 1)
    const cached = loadCachedBoard(profileScope(testProfile), 1)
    expect(cached?.board).toMatchObject({ color: '#321abc', default_view: 'list' })
    expect(cached?.cards[0]).toMatchObject({ revision: 5, assignee_user_id: 77, checklist_total: 2, comment_count: 2, github_url: 'https://github.com/hqorgs/projectshq/issues/42' })
    const pending = fetchBoard(other, 1)
    cancelProfileRequests(other)
    await expect(pending).rejects.toThrow()
    expect(loadCachedBoard(profileScope(other), 1)).toBeNull()
  }
  finally {
    Object.assign(g, previous)
  }
})

it('aborts token renewal when the calling request is cancelled', async () => {
  const g = globalThis as Record<string, unknown>
  const previous = { craft: g.craft, fetch: g.fetch }
  const storage = new Map<string, string>()
  const abort = new AbortController()
  const profile = { ...testProfile, refreshToken: 'refresh' }
  let cancelled = false
  try {
    g.craft = { storage: { getSync: (key: string) => storage.get(key), setSync: (key: string, value: string) => storage.set(key, value), keys: () => [] } }
    await saveProfiles({ activeId: profile.id, profiles: [profile] })
    const csrf = 'a'.repeat(64)
    g.fetch = async (url: string, options: RequestInit) => {
      if (url.endsWith('/api/v1/summary'))
        return Response.json({}, { headers: { 'Set-Cookie': 'X-CSRF-Token=' + csrf + '; Path=/' } })
      if (!url.endsWith('/auth/refresh'))
        return Response.json({}, { status: 401 })
      expect(options.credentials).toBe('omit')
      expect(new Headers(options.headers).get('cookie')).toBe('X-CSRF-Token=' + csrf)
      expect(new Headers(options.headers).get('x-csrf-token')).toBe(csrf)
      return new Promise<Response>((resolve) => {
        options.signal?.addEventListener('abort', () => {
          cancelled = true
          resolve(Response.json({ access_token: 'expired' }))
        })
        queueMicrotask(() => abort.abort())
      })
    }
    await expect(fetchWorkspace(profile, abort.signal)).rejects.toThrow()
    expect(cancelled).toBe(true)
    expect(activeProfile()?.token).toBe('access')
    removeProfile(profile.id)
  }
  finally {
    Object.assign(g, previous)
  }
})

it('rejects malformed successful JSON and accepts an empty delete response', async () => {
  const { deleteCard } = await import('../../resources/native/projectshq-client')
  const g = globalThis as Record<string, unknown>
  const original = g.fetch
  try {
    for (const body of ['not-json', '[]', 'null', '"text"', '{}']) {
      g.fetch = async () => new Response(body)
      await expect(fetchWorkspace(testProfile)).rejects.toThrow('Invalid')
      await expect(updateCard(testProfile, 10, { revision: 2 })).rejects.toThrow('Invalid')
    }
    g.fetch = async () => new Response(null, { status: 204 })
    expect(await deleteCard(testProfile, 10)).toEqual({ ok: true })
  }
  finally {
    g.fetch = original
  }
})

it('sends the server CSRF cookie and matching header on native password requests', async () => {
  const g = globalThis as Record<string, unknown>
  const original = g.fetch
  const csrf = 'c'.repeat(64)
  const input = { url: 'https://example.test', name: 'Morgan', email: 'morgan@example.test', password: 'invalid' }
  const requests: string[] = []
  try {
    g.fetch = async (url: string, options: RequestInit) => {
      requests.push(url)
      expect(options.credentials).toBe('omit')
      if (url.endsWith('/api/v1/summary'))
        return Response.json({}, { headers: { 'Set-Cookie': 'X-CSRF-Token=' + csrf + ', session=unrelated; Path=/; HttpOnly' } })
      const headers = new Headers(options.headers)
      expect(headers.get('cookie')).toBe('X-CSRF-Token=' + csrf)
      expect(headers.get('x-csrf-token')).toBe(csrf)
      return Response.json({ error: 'Check your details.' }, { status: 422 })
    }
    await expect(signInWithCredentials(input)).rejects.toThrow('Check your details.')
    await expect(registerAccount(input)).rejects.toThrow('Check your details.')
    expect(requests).toEqual(['/api/v1/summary', '/login', '/api/v1/summary', '/register'].map(path => input.url + path))
  }
  finally {
    g.fetch = original
  }
})

it('stops before sending a password when the server check fails or redirects', async () => {
  const g = globalThis as Record<string, unknown>
  const original = g.fetch
  const input = { url: 'https://example.test', email: 'morgan@example.test', password: 'invalid' }
  const requests: string[] = []
  try {
    for (const response of [Response.json({}, { status: 503 }), Response.json({})]) {
      if (response.ok)
        Object.defineProperty(response, 'redirected', { value: true })
      g.fetch = async (url: string) => {
        requests.push(url)
        return response
      }
      await expect(signInWithCredentials(input)).rejects.toThrow('server')
    }
    expect(requests).toEqual([input.url + '/api/v1/summary', input.url + '/api/v1/summary'])
  }
  finally {
    g.fetch = original
  }
})

it('reopens an ended live stream quietly and only reports one it cannot reopen', async () => {
  const g = globalThis as { fetch: unknown }
  const original = g.fetch
  const statuses: string[] = []
  let attempts = 0
  g.fetch = async () => {
    attempts++
    if (attempts === 3)
      throw new Error('offline')
    return new Response(new ReadableStream({ start: controller => controller.close() }), { headers: { 'content-type': 'text/event-stream' } })
  }
  const stop = subscribeWorkspaceStream({ id: 'live', name: 'Live', url: 'https://live.example.test', email: 'a@example.test', token: 't', createdAt: '2026-01-01' }, () => {}, status => statuses.push(status))
  try {
    await Bun.sleep(1700)
    expect(attempts).toBe(2)
    expect(statuses).toEqual(['connecting', 'connected'])
    await Bun.sleep(1500)
    expect(attempts).toBe(3)
    expect(statuses).toEqual(['connecting', 'connected', 'disconnected'])
  }
  finally {
    stop()
    g.fetch = original
  }
})

it('creates team workspaces and previews or confirms personal board transfers with team headers', async () => {
  const g = globalThis as Record<string, unknown>
  const original = g.fetch
  const calls: Array<{ url: string, method: string, teamHeader: string | null, body: unknown }> = []
  const testProfile = { id: 'team-ops', name: 'Ops', url: 'https://example.test', email: 'ops@example.test', token: 'tok', activeTeamId: 7, createdAt: '2026-01-01' }
  try {
    g.fetch = async (url: string, options: RequestInit = {}) => {
      const headers = new Headers(options.headers)
      calls.push({
        url,
        method: options.method || 'GET',
        teamHeader: headers.get('X-ProjectsHQ-Team'),
        body: options.body ? JSON.parse(String(options.body)) : null,
      })
      if (url.endsWith('/api/teams'))
        return Response.json({ ok: true, team: { id: 8, name: 'Core', description: 'Shared', role: 'owner', current: true, memberCount: 1 }, workspace: { id: 18, name: 'Core', slug: 'core', team_id: 8 } }, { status: 201 })
      if (url.endsWith('/api/workspace/transfer') && (!options.method || options.method === 'GET'))
        return Response.json({ teamId: 7, teamName: 'HQ', boards: [{ id: 12, name: 'Backlog', card_count: 4, eligible: true }] })
      return Response.json({ ok: true, boardId: 12, teamId: 7 })
    }

    const created = await createTeamWorkspace(testProfile, { name: 'Core', description: 'Shared' })
    expect(created.team.id).toBe(8)
    const preview = await previewWorkspaceTransfer(testProfile)
    expect(preview.boards).toEqual([{ id: 12, name: 'Backlog', card_count: 4, eligible: true }])
    const moved = await transferPersonalBoard(testProfile, { boardId: 12, teamId: 7, confirm: true })
    expect(moved.ok).toBe(true)

    expect(calls).toEqual([
      { url: 'https://example.test/api/teams', method: 'POST', teamHeader: '7', body: { name: 'Core', description: 'Shared' } },
      { url: 'https://example.test/api/workspace/transfer', method: 'GET', teamHeader: '7', body: null },
      { url: 'https://example.test/api/workspace/transfer', method: 'POST', teamHeader: '7', body: { boardId: 12, teamId: 7, confirm: true } },
    ])
  }
  finally {
    g.fetch = original
  }
})
