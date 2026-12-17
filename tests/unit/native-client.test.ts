import { describe, expect, it } from 'bun:test'
import {
  getLaunchAtLogin,
  purgeLegacyLocalStorageDuplicates,
  setLaunchAtLogin,
  setNativeAppMenus,
  writeCraftStorage,
} from '../../resources/native/desktop-sync'
import {
  buildBoardDigestMarkdown,
  buildCardAiPrompt,
  buildTeamRoster,
  cardBelongsToMember,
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
    github_issue_url: 'https://github.com/hqorgs/projectshq/issues/42',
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
    expect(compact.cards.length).toBe(250)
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

    expect(cardBelongsToMember({ ...sampleCards[0]!, assignee_name: 'Chris Breuer' }, roster[0]!, null)).toBe(true)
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
    expect(resolveMemberAvatar({ user_id: 2, name: 'Glenn Michael Torregosa', email: 'glenn@stacksjs.com' }, ws, [{ ...sampleCards[0]!, assignee_name: 'Glenn Michael Torregosa', assignee_avatar: 'https://avatars.githubusercontent.com/u/29087513?v=4' }])).toBe('https://avatars.githubusercontent.com/u/29087513?v=4&s=96')
  })
})
