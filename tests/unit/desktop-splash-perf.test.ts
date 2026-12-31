import { resolveMacosPrewarmWindows } from '@stacksjs/desktop-build'
import { compileNativeBundle } from '@stacksjs/stx/native'
import { mountNativeScreen } from '@stacksjs/stx/native/testing'
import { afterEach, beforeAll, expect, it } from 'bun:test'
import desktopConfig from '../../config/desktop'
import { warmDesktopAppearance } from '../../resources/native/desktop/appearance'
import { destinations } from '../../resources/native/desktop/navigation'
import { buildTeamRoster } from '../../resources/native/projectshq-client'

const profile = { id: 'perf', name: 'Perf User', token: 'sample-token', url: 'https://example.test', email: 'perf@example.test', activeBoardId: 1 }
const boards = [
  { id: 1, name: 'Platform', color: '#3366ff', workspace_id: 1, slug: 'platform', key_prefix: 'PLT', open_count: 3, card_count: 3 },
  { id: 2, name: 'Website', color: '#10b981', workspace_id: 1, slug: 'website', key_prefix: 'WEB', open_count: 1, card_count: 1 },
]
const columns = [
  { id: 1, name: 'Todo', board_id: 1, slug: 'todo', position: 1, state_category: 'unstarted' },
  { id: 2, name: 'Done', board_id: 1, slug: 'done', position: 2, state_category: 'completed' },
]
const cards = [
  { id: 10, title: 'Cache all pages on splash', card_type: 'feature', priority: 'urgent', position: 1, column_id: 1, board_id: 1, card_key: 'PLT-10', revision: 1, assignee_user_id: 1, assignee_name: 'Ada Park', due_date: '2026-12-31' },
  { id: 11, title: 'Prewarm Settings window', card_type: 'task', priority: 'high', position: 2, column_id: 1, board_id: 1, card_key: 'PLT-11', revision: 1, assignee_user_id: 1, assignee_name: 'Ada Park' },
  { id: 12, title: 'Ship v1.0.0 rc.5', card_type: 'task', priority: 'low', position: 3, column_id: 2, board_id: 1, card_key: 'PLT-12', revision: 1, assignee_user_id: 1, assignee_name: 'Ada Park' },
]
const websiteBoard = {
  board: boards[1],
  columns: [{ id: 21, name: 'Todo', board_id: 2, slug: 'todo', position: 1, state_category: 'unstarted' }],
  cards: [{ id: 20, title: 'Launch marketing hero', card_type: 'feature', priority: 'high', position: 1, column_id: 21, board_id: 2, card_key: 'WEB-20', revision: 1 }],
  sprints: [],
}
const member = { id: 1, user_id: 1, name: 'Ada Park', email: 'ada@example.test', role: 'owner', status: 'active' }
const workspace = {
  workspace: { id: 1, name: 'Acme', slug: 'acme' },
  team: { id: 1, name: 'Acme', role: 'owner', memberCount: 1, members: [member] },
  teams: [{ id: 1, name: 'Acme', role: 'owner', current: true, memberCount: 1 }],
  boards,
  user: { id: 1, name: 'Ada Park', email: 'ada@example.test' },
  stats: { totalCards: 4, openCards: 3, doneCards: 1, urgentOpen: 1, inProgressCards: 1, githubSyncedCards: 0, syncedReposCount: 0, totalReposCount: 0 },
  github: { connected: false, repos: [] },
  activities: [],
  priorityBreakdown: [{ priority: 'urgent', count: 1 }],
}
const inboxPayload = {
  items: [{ id: 501, board_id: 1, board_name: 'Platform', card_id: 10, card_key: 'PLT-10', card_title: 'Cache all pages on splash', action: 'comment.created', actor_name: 'Glenn', summary: '@ada ready to ship', created_at: '2026-12-30T10:00:00Z', unread: true, reason: 'mention' }],
  unreadCount: 1,
  lastSeenAt: null,
}
const triagePayload = {
  items: [{ id: 601, board_id: 1, board_name: 'Platform', column_id: 1, card_key: 'PLT-601', title: 'Incoming triage bug', priority: 'high', card_type: 'bug', position: 1, revision: 1 }],
}
const myIssuesPayload = {
  tab: 'assigned',
  cards: [cards[0]],
  counts: { assigned: 1, created: 1, activity: 1, completed: 1, unassigned: 0 },
}
const teamBoardsPayload = {
  team: workspace.team,
  members: [{ user_id: 1, name: 'Ada Park', email: 'ada@example.test', role: 'owner', board: null, open_count: 2, in_progress_count: 1, urgent_count: 1, done_count: 1, cards: [cards[0]] }],
}

let code = ''
beforeAll(async () => {
  const screens = { Main: 'resources/native/desktop/Main.stx', Settings: 'resources/native/desktop/Settings.stx' }
  code = (await compileNativeBundle({ screens, root: process.cwd() })).code
}, 30000)

const mounted: Array<() => void> = []
afterEach(() => {
  while (mounted.length)
    mounted.pop()?.()
})

function mountApp(name: 'Main' | 'Settings', options: { storage?: Record<string, string>, api?: (path: string) => unknown } = {}) {
  const calls: string[] = []
  const preloadedWindows: Array<Record<string, unknown>> = []
  let onCommand = (_id: string) => {}
  const screen = mountNativeScreen(code, name, {
    platform: 'macos',
    apiBase: profile.url,
    storage: { 'projectshq.native.profiles.v1': JSON.stringify({ activeId: profile.id, profiles: [profile] }), ...options.storage },
    globals: { AbortController, URL },
    craft: {
      menu: { set: () => {} },
      desktop: {
        onCommand(handler: typeof onCommand) { onCommand = handler },
        onMessage() {},
        onModifiers() {},
        post() {},
        preloadWindow: async (opts: Record<string, unknown>) => {
          preloadedWindows.push(opts)
          return { name: String(opts.name || 'settings') }
        },
        appearance: { get: async () => 'system', set: async (v: string) => v },
      },
    },
    api(path) {
      calls.push(path)
      const custom = options.api?.(path)
      if (custom !== undefined)
        return custom
      if (path.includes('/api/workspace'))
        return workspace
      if (path.startsWith('/api/boards/1?'))
        return { board: boards[0], columns, cards, sprints: [{ id: 9, board_id: 1, name: 'Cycle 1', status: 'active' }] }
      if (path.startsWith('/api/boards/2?'))
        return websiteBoard
      if (path.includes('/api/inbox'))
        return inboxPayload
      if (path.includes('/api/triage'))
        return triagePayload
      if (path.includes('/api/me/issues'))
        return myIssuesPayload
      if (path.includes('/api/team/boards'))
        return teamBoardsPayload
      if (path.includes('/api/labels'))
        return { labels: [{ id: 1, workspace_id: 1, name: 'perf', color: '#10b981' }] }
      if (path.includes('/api/views'))
        return { views: [{ id: 1, workspace_id: 1, owner_user_id: 1, is_shared: true, name: 'Urgent', filters: { priority: 'urgent' }, display: {} }] }
      if (path.includes('/api/boards/1/templates'))
        return { templates: [] }
      if (path.includes('/api/boards/1/sprints/velocity'))
        return { cycles: [], average_delivered_points: 5, average_delivered_cards: 2 }
      if (path.includes('/api/sprints/9/burndown'))
        return { sprint_id: 9, total_scope: 10, points: [{ date: '2026-12-30', ideal: 5, scope: 10, completed: 5 }] }
      if (path.includes('/api/sprints/9/insights'))
        return { sprint_id: 9, total_cards: 3, done_cards: 1, total_points: 10, done_points: 4, completion_rate: 40, unassigned_cards: 0, blocked_cards: 0, avg_cycle_time_hours: 6 }
      if (path.includes('/api/team/invitations'))
        return { invitations: [] }
      if (path.includes('/api/webhooks'))
        return { webhooks: [] }
      if (path.includes('/api/github/webhooks/deliveries'))
        return { deliveries: [] }
      return {}
    },
  })
  mounted.push(() => screen.unmount())
  return { screen, calls, preloadedWindows, command: (id: string) => onCommand(id), node: (id: string) => screen.byTestID(id) }
}

it('declares macOS splash preloading and Settings prewarm window in config/desktop.ts', () => {
  const macos = desktopConfig.macos!
  expect(macos.splash?.preloadScreens).toContain('Settings')
  expect(resolveMacosPrewarmWindows(macos.prewarmWindows)).toEqual([
    expect.objectContaining({
      name: 'settings',
      screen: 'Settings',
      route: 'Settings',
      title: 'ProjectsHQ Settings',
      titlebarStyle: 'transparent',
      width: 780,
      height: 560,
      minWidth: 660,
      minHeight: 460,
      keepAlive: true,
      closeBehavior: 'hide',
      when: 'splash',
    }),
  ])
})

it('preloads every page, Settings window, and secondary boards during splash for 0ms instant switching', async () => {
  const app = mountApp('Main')

  await app.screen.waitFor(() => app.calls.some(p => p.includes('/api/inbox')), 'inbox preloaded during splash')
  await app.screen.waitFor(() => app.calls.some(p => p.includes('/api/triage')), 'triage preloaded during splash')
  await app.screen.waitFor(() => app.calls.some(p => p.includes('/api/me/issues')), 'my-issues preloaded during splash')
  await app.screen.waitFor(() => app.calls.some(p => p.includes('/api/team/boards')), 'team boards preloaded during splash')
  await app.screen.waitFor(() => app.calls.some(p => p.includes('/api/team/invitations')), 'team invitations preloaded during splash')
  await app.screen.waitFor(() => app.calls.some(p => p.includes('/api/sprints/9/burndown')), 'cycle burndown preloaded during splash')
  await app.screen.waitFor(() => app.calls.some(p => p.startsWith('/api/boards/2?')), 'secondary board preloaded during splash')
  await app.screen.waitFor(() => app.preloadedWindows.some(w => w.route === 'Settings'), 'Settings window prewarmed during splash')
  await app.screen.settle()

  const callsAfterSplash = app.calls.length
  const startedAt = performance.now()
  for (const dest of destinations) {
    app.command(`nav-${dest.id}`)
    await app.screen.settle()
  }
  const elapsedMs = performance.now() - startedAt

  // Switching across all 10 pages should reuse fresh preloaded data without extra fetches or loading spinners.
  expect(app.calls.length).toBe(callsAfterSplash)
  expect(elapsedMs).toBeLessThan(2000)

  app.command('nav-inbox')
  await app.screen.settle()
  expect(app.screen.texts()).toContain('Glenn · @ada ready to ship')
  expect(app.screen.texts()).not.toContain('Loading inbox…')

  app.command('nav-triage')
  await app.screen.settle()
  expect(app.screen.texts()).toContain('Incoming triage bug')
  expect(app.screen.texts()).not.toContain('Loading triage queue…')

  app.command('nav-my-issues')
  await app.screen.settle()
  expect(app.screen.texts()).toContain('Cache all pages on splash')
  expect(app.screen.texts()).not.toContain('Loading your issues…')

  expect(app.screen.mutationErrors).toEqual([])

  // Second cold launch with an unreachable/stalled network hydrates every page from disk cache on frame 0.
  const savedCache = Object.fromEntries(Object.entries(app.screen.stored).filter(([k]) => k.startsWith('projectshq.native.cache')))
  const offline = mountApp('Main', {
    storage: savedCache as Record<string, string>,
    api: () => new Promise(() => {}),
  })
  await offline.screen.settle()
  offline.command('nav-inbox')
  await offline.screen.settle()
  expect(offline.screen.texts()).toContain('Glenn · @ada ready to ship')

  offline.command('nav-triage')
  await offline.screen.settle()
  expect(offline.screen.texts()).toContain('Incoming triage bug')

  offline.command('nav-my-issues')
  await offline.screen.settle()
  expect(offline.screen.texts()).toContain('Cache all pages on splash')

  offline.screen.press(offline.node('nav-project-2')!)
  await offline.screen.settle()
  expect(offline.screen.texts()).toContain('Launch marketing hero')
  expect(offline.screen.mutationErrors).toEqual([])
}, 30000)

it('warms appearance catalog and renders Settings with deferred panes cleanly', async () => {
  warmDesktopAppearance('dark', 'ink-meridian', 'theme', boards)
  const settings = mountApp('Settings')
  await settings.screen.waitFor(() => settings.screen.texts().includes('ProjectsHQ Accounts'), 'Settings initial pane')
  expect(settings.screen.mutationErrors).toEqual([])
}, 30000)

it('handles newly created teams without a populated members array cleanly in buildTeamRoster', () => {
  const roster = buildTeamRoster({
    workspace: { id: 99, name: 'HQ Core', slug: 'hq-core' },
    user: { id: 7, name: 'Ada Park', email: 'ada@example.test' },
    team: { id: 42, name: 'HQ Core', role: 'owner', current: true } as any,
    boards: [],
  } as any)
  expect(roster).toHaveLength(1)
  expect(roster[0]).toMatchObject({ user_id: 7, name: 'Ada Park', role: 'owner', status: 'active' })
})
