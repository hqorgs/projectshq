import { compileNativeBundle } from '@stacksjs/stx/native'
import { mountNativeScreen } from '@stacksjs/stx/native/testing'
import { afterEach, beforeAll, expect, it } from 'bun:test'
import { desktopAppearance, lookFromMessage } from '../../resources/native/desktop/appearance'
import { destinationCommand, destinationMenu, destinations } from '../../resources/native/desktop/navigation'

const profile = { id: 'test', name: 'Test', token: 'sample', url: 'https://example.test', email: 'test@example.test', activeBoardId: 1 }
const boards = [
  { id: 1, name: 'Platform', color: '#3366ff', workspace_id: 1, slug: 'platform', key_prefix: 'PLT', open_count: 3 },
  { id: 2, name: 'Website', color: '#10b981', workspace_id: 1, slug: 'website', key_prefix: 'WEB', open_count: 0 },
]
const columns = [
  { id: 1, name: 'Todo', board_id: 1, slug: 'todo', position: 1, state_category: 'unstarted' },
  { id: 2, name: 'Done', board_id: 1, slug: 'done', position: 2, state_category: 'completed' },
]
const cards = [10, 11, 12].map((id, index) => ({ id, title: `Card ${id}`, card_type: 'task', priority: 'low', position: id, column_id: index === 2 ? 2 : 1, board_id: 1, card_key: `PLT-${id}`, revision: 1, assignee_user_id: 1 }))
const member = { user_id: 1, name: 'Ada Park', email: 'ada@example.test', role: 'owner', status: 'active' }
const workspace = {
  workspace: { id: 1, name: 'Acme', slug: 'acme' },
  team: { id: 1, name: 'Acme', role: 'owner', members: [member] },
  teams: [{ id: 1, name: 'Acme', role: 'owner' }],
  boards,
  user: { id: 1, name: 'Ada Park', email: 'ada@example.test' },
  stats: { totalCards: 3, openCards: 2, doneCards: 1, urgentOpen: 0, inProgressCards: 0, githubSyncedCards: 0, syncedReposCount: 0, totalReposCount: 0 },
  github: { connected: false, repos: [] },
  activities: [],
  priorityBreakdown: [],
}

let code = ''
let mobileCode = ''
beforeAll(async () => {
  const screens = { Main: 'resources/native/desktop/Main.stx', Settings: 'resources/native/desktop/Settings.stx' }
  code = (await compileNativeBundle({ screens, root: process.cwd() })).code
}, 30000)

async function getMobileCode(): Promise<string> {
  if (!mobileCode) {
    const mobileScreens = { Boards: 'resources/native/mobile/Boards.stx', GitHub: 'resources/native/mobile/GitHub.stx', Settings: 'resources/native/mobile/Settings.stx' }
    mobileCode = (await compileNativeBundle({ screens: mobileScreens, root: process.cwd() })).code
  }
  return mobileCode
}

const open: Array<() => void> = []
afterEach(() => {
  while (open.length)
    open.pop()?.()
})

/** Both windows of the app on one preference store, with the messages one sends reaching the other. */
function launch(name: 'Main' | 'Settings', options: { storage?: Record<string, string>, teamBoards?: () => unknown, api?: (path: string, init?: RequestInit) => unknown, craft?: Record<string, unknown>, params?: Record<string, unknown> } = {}) {
  const host = {
    command: (_id: string) => {},
    message: (_message: Record<string, unknown>) => {},
    modifiers: (_held: Record<string, boolean>) => {},
    sent: [] as Array<Record<string, unknown>>,
    menus: [] as Array<{ label: string, items: Array<{ id?: string, checked?: boolean }> }>,
    native: 'system',
    shown: [] as string[],
    choose: null as string | null,
  }
  const screen = mountNativeScreen(code, name, {
    platform: 'macos',
    apiBase: profile.url,
    params: options.params,
    storage: { 'projectshq.native.profiles.v1': JSON.stringify({ activeId: profile.id, profiles: [profile] }), ...options.storage },
    globals: { AbortController, URL },
    craft: {
      menu: { set: (menus: typeof host.menus) => { host.menus = menus } },
      desktop: {
        onCommand(handler: typeof host.command) { host.command = handler },
        onMessage(handler: typeof host.message) { host.message = handler },
        onModifiers(handler: typeof host.modifiers) { host.modifiers = handler },
        post(message: Record<string, unknown>) { host.sent.push(message) },
        contextMenu: async (items: Array<{ title: string }>) => {
          host.shown = items.map(item => item.title)
          return host.choose
        },
        appearance: { get: async () => host.native, set: async (value: string) => (host.native = value) },
      },
      ...options.craft,
    },
    api(path, init) {
      const own = options.api?.(path, init)
      if (own !== undefined)
        return own
      if (path.includes('/api/workspace'))
        return workspace
      if (path.includes('/api/team/boards'))
        return options.teamBoards ? options.teamBoards() : { team: workspace.team, members: [] }
      const project = boards.find(b => path.startsWith(`/api/boards/${b.id}?`))
      if (project)
        return { board: project, columns, cards, sprints: [] }
      return {}
    },
  })
  open.push(() => screen.unmount())
  return { screen, host, node: (id: string) => screen.byTestID(id) }
}

const selected = (node: { props: Record<string, unknown> } | undefined) => (node?.props.accessibilityState as { selected?: boolean } | undefined)?.selected

it('draws one selection, marks the open project, and opens each page by row, shortcut and menu', async () => {
  const { screen, host, node } = launch('Main')
  await screen.waitFor(() => !!node('nav-project-1'), 'projects')
  const rows = () => [...destinations.map(page => 'nav-' + page.id), 'nav-project-1', 'nav-project-2'].filter(id => selected(node(id)))
  expect(rows()).toEqual(['nav-overview'])
  expect(node('nav-project-1')?.props.accessibilityLabel).toBe('Platform, 3, current')
  expect(node('nav-project-2')?.props.accessibilityLabel).toBe('Website')
  for (const page of destinations) {
    host.command('nav-' + page.id)
    await screen.settle()
    expect(rows()).toEqual(['nav-' + page.id])
  }
  screen.press(node('nav-list')!)
  await screen.settle()
  expect(rows()).toEqual(['nav-list'])
  expect(destinationCommand('nav-nowhere')).toBeNull()
  expect(destinationMenu().filter(item => item.id).map(item => item.shortcut)).toEqual(destinations.map(page => 'cmd+' + page.key))
  expect(new Set(destinations.map(page => page.key)).size).toBe(destinations.length)
  expect(screen.mutationErrors).toEqual([])
}, 30000)

it('shows shortcuts while Command is held, in place of the counts', async () => {
  const { screen, host, node } = launch('Main')
  await screen.waitFor(() => String(node('nav-board')?.props.accessibilityLabel) === 'Board, 3', 'board count')
  expect(screen.texts()).not.toContain('⌘2')
  host.modifiers({ command: true })
  await screen.settle()
  expect(screen.texts()).toEqual(expect.arrayContaining(['⌘1', '⌘2', '⌘0', '⌘,']))
  // The command menu lists the same shortcuts, so the sidebar puts its own away.
  screen.press(node('sidebar-command-menu')!)
  await screen.settle()
  expect(screen.texts().filter(text => text === '⌘2')).toHaveLength(1)
  screen.press(node('command-menu-dismiss')!)
  await screen.settle()
  expect(node('command-menu-dismiss')).toBeUndefined()
  host.modifiers({})
  await screen.settle()
  expect(screen.texts()).not.toContain('⌘2')
}, 30000)

const website = { board: boards[1], columns: [{ ...columns[0], id: 21, board_id: 2 }], cards: [{ ...cards[0], id: 20, board_id: 2, column_id: 21, card_key: 'WEB-20', title: 'Launch page' }], sprints: [] }

it('finds a project from the command menu and opens it with Return', async () => {
  const { screen, host, node } = launch('Main', { api: path => path.startsWith('/api/boards/2?') ? website : undefined })
  await screen.waitFor(() => !!node('nav-project-2'), 'projects')
  screen.press(node('sidebar-command-menu')!)
  await screen.waitFor(() => !!node('command-menu-input'), 'the menu')
  expect(node('cmd-item-cmd-board')?.props.accessibilityState).toEqual({ selected: false })
  screen.type(node('command-menu-input')!, 'web site')
  await screen.settle()
  expect(selected(node('cmd-item-proj-2'))).toBe(true)
  screen.press(node('command-menu-input')!, 'onSubmitEditing', {})
  await screen.settle()
  expect(node('command-menu-dismiss')).toBeUndefined()
  expect(selected(node('nav-board'))).toBe(true)
  expect(node('nav-project-2')?.props.accessibilityLabel).toBe('Website, current')
  host.command('command-menu')
  await screen.settle()
  screen.type(node('command-menu-input')!, 'zzzz')
  await screen.settle()
  expect(node('cmd-item-proj-2')).toBeUndefined()
  // A page's shortcut works with the menu open, and closes it.
  host.command('nav-list')
  await screen.settle()
  expect(node('command-menu-dismiss')).toBeUndefined()
}, 30000)

it('opens a project without waiting for the server', async () => {
  const answer = Promise.withResolvers<unknown>()
  const first = launch('Main', { api: path => path.startsWith('/api/boards/2?') ? answer.promise : undefined })
  await first.screen.waitFor(() => !!first.node('nav-project-2'), 'projects')
  first.screen.press(first.node('nav-project-2')!)
  await first.screen.settle()
  // Never read before: the project opens at once with its columns drawn empty, not the last project's issues.
  expect(first.node('nav-project-2')?.props.accessibilityLabel).toBe('Website, current')
  expect(first.node('board-loading')).toBeDefined()
  expect(first.screen.texts()).not.toContain('Card 10')
  answer.resolve(website)
  await first.screen.waitFor(() => first.screen.texts().includes('Launch page'), 'its issues')
  expect(first.node('board-loading')).toBeUndefined()
  await first.screen.waitFor(() => Object.keys(first.screen.stored).some(key => key.endsWith('.2')), 'its saved copy')

  // On the next launch the saved copy is there before the server has said anything.
  const saved = Object.fromEntries(Object.entries(first.screen.stored).filter(([key]) => key.startsWith('projectshq.native.cache')))
  const next = launch('Main', { storage: saved as Record<string, string>, api: path => path.startsWith('/api/boards/2?') ? new Promise(() => {}) : undefined })
  await next.screen.waitFor(() => !!next.node('nav-project-2'), 'projects')
  next.screen.press(next.node('nav-project-1')!)
  await next.screen.settle()
  next.screen.press(next.node('nav-project-2')!)
  await next.screen.settle()
  expect(next.screen.texts()).toContain('Launch page')
  expect(next.node('board-loading')).toBeUndefined()
}, 30000)

it('follows every choice made in Settings', async () => {
  const main = launch('Main')
  const settings = launch('Settings')
  await main.screen.waitFor(() => !!main.node('nav-project-1'), 'main window')
  settings.host.message({ type: 'projectshq:settings-pane', pane: 'interface' })
  await settings.screen.waitFor(() => !!settings.node('appearance-mode'), 'interface pane mounted')
  const pane = () => main.node('workspace-sheet')!.style
  const choose = async (id: string, value: unknown, event = 'onValueChange') => {
    settings.screen.press(settings.node(id)!, event, event === 'onValueChange' && typeof value !== 'boolean' ? { value } : value)
    await settings.screen.settle()
    for (const message of settings.host.sent.splice(0))
      main.host.message(message)
    await main.screen.settle()
  }

  const light = pane().backgroundColor
  await choose('appearance-mode', 'dark')
  expect(settings.host.native).toBe('dark')
  expect(pane().backgroundColor).not.toBe(light)
  await choose('appearance-mode', 'light')
  expect(pane().backgroundColor).toBe(light)

  await choose('interface-style', 'classic')
  expect(pane().backgroundColor).not.toBe(light)
  await choose('interface-style', 'glass')

  expect(pane()).toMatchObject({ marginLeft: 240, marginRight: 8 })
  await choose('toolbar-layout', 'right')
  expect(main.node('sidebar')?.style).toMatchObject({ right: 0 })
  expect(pane()).toMatchObject({ marginLeft: 8, marginRight: 240 })
  await choose('toolbar-layout', 'above')
  expect(main.node('sidebar')).toBeUndefined()
  expect(selected(main.node('tab-overview'))).toBe(true)
  expect(pane()).toMatchObject({ marginTop: 46, marginLeft: 8 })
  main.screen.press(main.node('tab-board')!)
  await main.screen.settle()
  expect(selected(main.node('tab-board'))).toBe(true)
  await choose('toolbar-layout', 'left')

  await choose('shortcut-hint-mode', 'always')
  expect(main.screen.texts()).toContain('⌘2')
  await choose('toolbar-behavior', 'hidden')
  expect(main.node('sidebar')).toBeUndefined()
  expect(pane()).toMatchObject({ marginLeft: 8 })
  main.host.command('reveal-toolbar')
  await main.screen.settle()
  expect(main.node('sidebar')).toBeDefined()
  expect(pane()).toMatchObject({ marginLeft: 8 })
  main.host.command('close-overlay')
  await main.screen.settle()
  expect(main.node('sidebar')).toBeUndefined()

  // And from the main window's own View menu.
  main.host.command('behavior-always')
  await main.screen.settle()
  expect(main.node('sidebar')).toBeDefined()
  expect(main.screen.mutationErrors).toEqual([])
  expect(settings.screen.mutationErrors).toEqual([])
}, 30000)

it('shows the toolbar at its edge under Show on hover, and hides it when the pointer leaves', async () => {
  const { screen, node } = launch('Main', { storage: { 'projectshq.native.interface.v1': JSON.stringify({ behavior: 'hover' }) } })
  await screen.waitFor(() => screen.texts().includes('Platform'), 'workspace')
  const move = (x: number) => screen.press(node('toolbar-hover-sensor')!, 'onPointerMove', { x, y: 300, width: 1260, height: 800 })
  expect(node('sidebar')).toBeUndefined()
  move(600)
  await screen.settle()
  expect(node('sidebar')).toBeUndefined()
  move(3)
  await screen.settle()
  expect(node('sidebar')).toBeDefined()
  move(700)
  await screen.waitFor(() => !node('sidebar'), 'the toolbar to hide')
}, 30000)

it('opens the team menu over the page and closes it from outside', async () => {
  const { screen, host, node } = launch('Main')
  await screen.waitFor(() => !!node('nav-project-1'), 'projects')
  host.command('toggle-toolbar')
  await screen.settle()
  expect(node('sidebar')).toBeUndefined()
  host.command('switcher')
  await screen.settle()
  expect(node('sidebar')).toBeDefined()
  expect(selected(node('select-team-1'))).toBe(true)
  screen.press(node('team-switcher-dismiss')!)
  await screen.settle()
  expect(node('team-switcher-panel')).toBeUndefined()
  screen.press(node('add-project')!)
  await screen.settle()
  expect(node('switcher-new-board-name')).toBeDefined()
  expect(node('create-project')?.props.disabled).toBe(true)
}, 30000)

it('counts only open work in Team Pulse, and uses the team totals once they load', async () => {
  const label = (count: number) => `Open personal board for Ada Park, ${count} open issues`
  const local = launch('Main', { teamBoards: () => { throw new Error('offline') } })
  await local.screen.waitFor(() => !!local.screen.find(n => n.props.accessibilityLabel === label(2)), 'open cards on this board')
  await local.screen.settle()
  expect(local.node('error-banner')).toBeUndefined()
  const team = launch('Main', { teamBoards: () => ({ team: workspace.team, members: [{ ...member, board: null, open_count: 9, in_progress_count: 1, urgent_count: 0, done_count: 4, cards: [] }] }) })
  await team.screen.waitFor(() => !!team.screen.find(n => n.props.accessibilityLabel === label(9)), 'team totals')
}, 30000)

it('keeps how a board is shown for the next launch, and ignores what it cannot read', async () => {
  const first = launch('Main')
  await first.screen.waitFor(() => !!first.node('nav-project-1'), 'projects')
  first.host.command('nav-board')
  first.screen.press(first.node('detail-split')!, 'onResize', { sizes: [1000, 0] })
  await first.screen.waitFor(() => !!first.node('board-density'), 'the board toolbar')
  first.screen.press(first.node('board-density')!)
  first.screen.press(first.node('board-sort')!, 'onValueChange', { value: 'due' })
  await first.screen.settle()
  const key = 'projectshq.desktop.display.v1'
  const reopen = async (display: string) => {
    const { screen, host, node } = launch('Main', { storage: { [key]: display } })
    await screen.waitFor(() => !!node('nav-project-1'), 'projects')
    host.command('nav-board')
    screen.press(node('detail-split')!, 'onResize', { sizes: [1000, 0] })
    await screen.waitFor(() => !!node('board-density'), 'the board toolbar')
    return [node('board-density')?.props.title, node('board-sort')?.props.value]
  }
  expect(await reopen(first.screen.stored[key]!)).toEqual(['Show full cards', 'due'])
  expect(await reopen('{"sort":"sideways","collapsed":"x"}')).toEqual(['Show compact cards', 'position'])
}, 30000)

it('keeps text readable on the brand color in both schemes', () => {
  const channel = (value: number) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
  const luminance = (hex: string) => [1, 3, 5].reduce((sum, at, i) => sum + channel(Number.parseInt(hex.slice(at, at + 2), 16) / 255) * [0.2126, 0.7152, 0.0722][i]!, 0)
  const contrast = (a: string, b: string) => {
    const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y)
    return (high! + 0.05) / (low! + 0.05)
  }
  for (const dark of [false, true]) {
    const look = desktopAppearance(dark)
    expect(contrast(look.primaryCta.color, look.primaryCta.backgroundColor)).toBeGreaterThan(4.5)
    expect(contrast(look.link.color, look.backgroundHex)).toBeGreaterThan(4.5)
  }
})

it('keeps the rarely used board tools in one menu, and folds the rest into it when narrow', async () => {
  const { screen, host, node } = launch('Main')
  await screen.waitFor(() => !!node('nav-project-1'), 'projects')
  host.command('nav-board')
  // A window that opens small folds them before the split view has reported any width.
  await screen.waitFor(() => !!node('board-more-btn'), 'the board toolbar')
  expect(node('board-density')).toBeUndefined()
  screen.press(node('detail-split')!, 'onResize', { sizes: [1000, 0] })
  await screen.settle()
  expect(node('board-density')).toBeDefined()
  screen.press(node('board-more-btn')!)
  await screen.settle()
  const tools = ['Add Column', 'Archived Issues', 'Project Settings', 'Export as CSV…', 'Export as Markdown…', 'Export as JSON…']
  expect(host.shown.filter(Boolean)).toEqual(tools)
  screen.press(node('detail-split')!, 'onResize', { sizes: [690, 0] })
  await screen.settle()
  for (const id of ['board-select-mode', 'board-density'])
    expect(node(id)).toBeUndefined()
  host.choose = 'settings'
  screen.press(node('board-more-btn')!)
  await screen.settle()
  expect(host.shown.filter(Boolean)).toEqual(['Select Issues', 'Show Compact Cards', ...tools])
  screen.press(node('detail-split')!, 'onResize', { sizes: [1000, 0] })
  await screen.settle()
  expect(node('board-density')).toBeDefined()
}, 30000)

it('reads the inbox again when leaving its archive, and refreshes the page that is open', async () => {
  const item = (id: number, archived: boolean) => ({ id, card_id: 10, card_key: `PLT-${id}`, card_title: `Update ${id}`, board_name: 'Platform', actor_name: 'Ada Park', summary: 'moved it', reason: 'activity', unread: true, read_at: null, archived_at: archived ? '2026-01-02T00:00:00Z' : null, created_at: '2026-01-01T00:00:00Z' })
  const { screen, host, node } = launch('Main', {
    api: (path) => {
      if (path.includes('/api/me/inbox') || path.includes('/api/inbox'))
        return { items: /archived/.test(path) ? [item(1, false), item(2, true), item(3, false)] : [item(1, false)] }
      if (path.includes('my-issues') || path.includes('/api/me/issues'))
        return { cards: [], counts: { assigned: 0, created: 0, activity: 0 } }
      return undefined
    },
  })
  await screen.waitFor(() => !!node('nav-project-1'), 'projects')
  host.command('nav-inbox')
  await screen.waitFor(() => screen.texts().includes('Update 1'), 'the inbox')
  screen.press(node('inbox-filter')!, 'onValueChange', { value: 'archived' })
  await screen.waitFor(() => screen.texts().includes('Update 2'), 'the archive')
  screen.press(node('inbox-filter')!, 'onValueChange', { value: 'all' })
  // Item 3 is snoozed: only the archive's answer holds it.
  await screen.waitFor(() => screen.texts().includes('Update 1') && !screen.texts().includes('Update 3'), 'the inbox again')
  host.command('nav-my-issues')
  await screen.settle()
  const reads = () => screen.requests.filter(request => request.includes('issues') && request.includes('/me')).length
  const before = reads()
  expect(before).toBeGreaterThan(0)
  screen.press(node('toolbar-refresh')!)
  await screen.waitFor(() => reads() > before, 'my issues read again')
}, 30000)

it('persists desktop Rex theme picks across relaunch, syncs Settings to Main, and falls back on unknown IDs', async () => {
  const main = launch('Main')
  const settings = launch('Settings')
  await main.screen.waitFor(() => !!main.node('nav-project-1'), 'main window')
  settings.host.message({ type: 'projectshq:settings-pane', pane: 'themes' })
  await settings.screen.waitFor(() => !!settings.node('swatch-glacier-mint'), 'themes pane mounted')
  const initialPaneBg = main.node('workspace-sheet')!.style.backgroundColor

  settings.screen.press(settings.node('swatch-glacier-mint')!)
  await settings.screen.settle()
  expect(settings.screen.stored['projectshq.desktop.theme.light']).toBe('glacier-mint')
  for (const message of settings.host.sent.splice(0))
    main.host.message(message)
  await main.screen.settle()
  const glacierPaneBg = main.node('workspace-sheet')!.style.backgroundColor
  expect(glacierPaneBg).not.toBe(initialPaneBg)

  const relaunched = launch('Main', {
    storage: {
      'projectshq.desktop.theme.light': settings.screen.stored['projectshq.desktop.theme.light']!,
    },
  })
  await relaunched.screen.waitFor(() => !!relaunched.node('nav-project-1'), 'relaunched main')
  expect(relaunched.node('workspace-sheet')!.style.backgroundColor).toBe(glacierPaneBg)

  const recovered = launch('Main', {
    storage: {
      'projectshq.desktop.theme.light': 'removed-palette-id',
      'projectshq.desktop.theme.dark': 'removed-dark-id',
    },
  })
  await recovered.screen.waitFor(() => !!recovered.node('nav-project-1'), 'recovered main')
  expect(recovered.node('workspace-sheet')!.style.backgroundColor).toBe(initialPaneBg)
  expect(recovered.screen.mutationErrors).toEqual([])
}, 30000)

it('switches and persists shared Rex themes across mobile Settings and Boards', async () => {
  const compiledMobile = await getMobileCode()
  const sharedStorage: Record<string, string> = {
    'projectshq.native.profiles.v1': JSON.stringify({ activeId: profile.id, profiles: [profile] }),
    'projectshq.mobile.theme': 'dark',
  }
  const mountMobile = (name: 'Boards' | 'Settings', storage: Record<string, string>) => {
    const screen = mountNativeScreen(compiledMobile, name, {
      platform: 'ios',
      apiBase: profile.url,
      storage,
      globals: { AbortController, URL },
      api(path) {
        if (path.includes('/api/workspace'))
          return workspace
        const project = boards.find(b => path.startsWith(`/api/boards/${b.id}?`))
        if (project)
          return { board: project, columns, cards, sprints: [] }
        return {}
      },
    })
    open.push(() => screen.unmount())
    return screen
  }

  const settings = mountMobile('Settings', sharedStorage)
  await settings.waitFor(() => !!settings.byTestID('mobile-swatch-ink-meridian'), 'mobile settings swatches')
  expect(selected(settings.byTestID('mobile-appearance-dark'))).toBe(true)
  expect(selected(settings.byTestID('mobile-swatch-ink-meridian'))).toBe(true)

  settings.press(settings.byTestID('mobile-swatch-abyssal-trench')!)
  await settings.settle()
  expect(settings.stored['projectshq.desktop.theme.dark']).toBe('abyssal-trench')
  expect(selected(settings.byTestID('mobile-swatch-abyssal-trench'))).toBe(true)

  const darkBoards = mountMobile('Boards', { ...sharedStorage, ...settings.stored })
  await darkBoards.waitFor(() => !!darkBoards.byTestID('mobile-boards-scroll'), 'mobile boards')
  const abyssalCanvas = darkBoards.byTestID('mobile-boards-scroll')!.style.backgroundColor

  settings.press(settings.byTestID('mobile-appearance-light')!)
  await settings.settle()
  settings.press(settings.byTestID('mobile-swatch-glacier-mint')!)
  await settings.settle()
  expect(settings.stored['projectshq.desktop.theme.light']).toBe('glacier-mint')

  const lightBoards = mountMobile('Boards', { ...sharedStorage, ...settings.stored })
  await lightBoards.waitFor(() => !!lightBoards.byTestID('mobile-boards-scroll'), 'light mobile boards')
  expect(lightBoards.byTestID('mobile-boards-scroll')!.style.backgroundColor).not.toBe(abyssalCanvas)
  expect(settings.mutationErrors).toEqual([])
  expect(darkBoards.mutationErrors).toEqual([])
  expect(lightBoards.mutationErrors).toEqual([])
}, 30000)

it('creates a new team workspace from both desktop and mobile switchers and activates it', async () => {
  const createdCalls: Array<{ path: string, body: any }> = []
  const newTeam = { id: 42, name: 'HQ Core', description: 'Shared tasks', role: 'owner', current: true, memberCount: 1 }
  const desktop = launch('Main', {
    api(path, init) {
      if (path === '/api/teams' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body || '{}'))
        createdCalls.push({ path, body })
        return { ok: true, team: { ...newTeam, name: body.name }, workspace: { id: 99, name: body.name, slug: 'hq-core-team-42', team_id: 42 } }
      }
      if (path.includes('/api/workspace')) {
        const headers = new Headers(init?.headers)
        if (headers.get('X-ProjectsHQ-Team') === '42') {
          return {
            ...workspace,
            team: newTeam,
            teams: [...(workspace.teams ?? []), newTeam],
            workspace: { ...workspace.workspace, id: 99, name: 'HQ Core' },
          }
        }
        return workspace
      }
      const project = boards.find(b => path.startsWith(`/api/boards/${b.id}?`))
      if (project)
        return { board: project, columns, cards, sprints: [] }
      return {}
    },
  })

  await desktop.screen.waitFor(() => !!desktop.node('team-switcher'), 'desktop switcher ready')
  desktop.screen.press(desktop.node('team-switcher')!)
  await desktop.screen.waitFor(() => !!desktop.node('switcher-new-team'), 'new team button visible')
  desktop.screen.press(desktop.node('switcher-new-team')!)
  await desktop.screen.waitFor(() => !!desktop.node('switcher-new-team-name'), 'new team input visible')
  desktop.screen.type(desktop.node('switcher-new-team-name')!, 'HQ Core')
  desktop.screen.type(desktop.node('switcher-new-team-desc')!, 'Shared tasks')
  await desktop.screen.settle()
  desktop.screen.press(desktop.node('create-team')!)
  await desktop.screen.waitFor(() => createdCalls.length === 1, 'POST /api/teams sent from desktop')
  await desktop.screen.settle()
  expect(createdCalls[0]).toEqual({ path: '/api/teams', body: { name: 'HQ Core', description: 'Shared tasks' } })
  expect(desktop.screen.texts()).toContain('HQ Core')
  expect(desktop.screen.mutationErrors).toEqual([])

  const mobileCalls: Array<{ path: string, body: any }> = []
  const mobile = mountNativeScreen(await getMobileCode(), 'Boards', {
    platform: 'ios',
    apiBase: profile.url,
    storage: { 'projectshq.native.profiles.v1': JSON.stringify({ activeId: profile.id, profiles: [profile] }) },
    globals: { AbortController, URL },
    api(path, init) {
      if (path === '/api/teams' && init?.method === 'POST') {
        const body = JSON.parse(String(init.body || '{}'))
        mobileCalls.push({ path, body })
        return { ok: true, team: { ...newTeam, id: 43, name: body.name }, workspace: { id: 100, name: body.name, slug: 'mobile-team-43', team_id: 43 } }
      }
      if (path.includes('/api/workspace'))
        return workspace
      const project = boards.find(b => path.startsWith(`/api/boards/${b.id}?`))
      if (project)
        return { board: project, columns, cards, sprints: [] }
      return {}
    },
  })
  open.push(() => mobile.unmount())
  await mobile.waitFor(() => !!mobile.byTestID('team-switcher'), 'mobile team switcher ready')
  mobile.press(mobile.byTestID('team-switcher')!)
  await mobile.waitFor(() => !!mobile.byTestID('mobile-new-team-toggle'), 'mobile new team toggle')
  mobile.press(mobile.byTestID('mobile-new-team-toggle')!)
  await mobile.waitFor(() => !!mobile.byTestID('mobile-new-team-name'), 'mobile new team input')
  mobile.type(mobile.byTestID('mobile-new-team-name')!, 'Mobile Squad')
  await mobile.settle()
  mobile.press(mobile.byTestID('mobile-create-team')!)
  await mobile.waitFor(() => mobileCalls.length === 1, 'POST /api/teams sent from mobile')
  await mobile.settle()
  expect(mobileCalls[0]).toEqual({ path: '/api/teams', body: { name: 'Mobile Squad' } })
  expect(mobile.mutationErrors).toEqual([])
}, 30000)

it('manages team invitations, member roles, removals, and personal board transfers on desktop', async () => {
  const teammate = { user_id: 2, name: 'Chris Breuer', email: 'chris@example.test', role: 'member', status: 'active' }
  const teamWs = {
    ...workspace,
    team: { ...workspace.team, members: [member, teammate] },
  }
  const calls: Array<{ method: string, path: string, body: unknown }> = []
  let activeMembers = [member, teammate]
  const desktop = launch('Main', {
    teamBoards: () => ({
      team: { ...workspace.team, members: activeMembers },
      members: activeMembers.map(m => ({ ...m, board: null, open_count: 0, in_progress_count: 0, urgent_count: 0, done_count: 0, cards: [] })),
    }),
    api(path, init) {
      const method = init?.method || 'GET'
      const body = init?.body ? JSON.parse(String(init.body)) : null
      if (path.includes('/api/workspace') && !path.includes('/transfer'))
        return { ...teamWs, team: { ...teamWs.team, members: activeMembers } }
      if (path === '/api/team/invitations' && method === 'GET') {
        return {
          invitations: [{ id: 70, team_id: 1, email: 'pending@example.test', role: 'member', status: 'pending', expires_at: null, created_at: '2026-12-28T00:00:00Z' }],
        }
      }
      if (path === '/api/team/invitations' && method === 'POST') {
        calls.push({ method, path, body })
        return {
          invitation: { id: 71, team_id: 1, email: body.email, role: body.role || 'member', status: 'pending', expires_at: null, created_at: '2026-12-28T00:00:00Z' },
          invite_token: 'tok-71',
          invite_url: 'https://example.test/invite?token=tok-71',
        }
      }
      if (path === '/api/team/invitations/70' && method === 'DELETE') {
        calls.push({ method, path, body })
        return { ok: true, id: 70 }
      }
      if (path === '/api/team/members/2' && method === 'PATCH') {
        calls.push({ method, path, body })
        activeMembers = activeMembers.map(m => (m.user_id === 2 ? { ...m, role: body.role } : m))
        return { ok: true, member: { id: 2, team_id: 1, user_id: 2, role: body.role } }
      }
      if (path === '/api/team/members/2' && method === 'DELETE') {
        calls.push({ method, path, body })
        activeMembers = activeMembers.filter(m => m.user_id !== 2)
        return { ok: true, user_id: 2 }
      }
      if (path === '/api/workspace/transfer' && method === 'GET') {
        calls.push({ method, path, body })
        return {
          teamId: 1,
          teamName: 'Acme',
          boards: [
            { id: 55, name: 'Personal Roadmap', card_count: 6, eligible: true },
            { id: 56, name: 'GitHub Linked', card_count: 2, eligible: false },
          ],
        }
      }
      if (path === '/api/workspace/transfer' && method === 'POST') {
        calls.push({ method, path, body })
        return { ok: true, boardId: body.boardId, teamId: body.teamId }
      }
      return undefined
    },
  })

  await desktop.screen.waitFor(() => !!desktop.node('nav-project-1') && !!desktop.node('nav-team'), 'workspace and nav-team ready')
  desktop.screen.press(desktop.node('nav-team')!)
  await desktop.screen.waitFor(() => !!desktop.node('desktop-team-invitations') && !!desktop.node('desktop-revoke-invite-70'), 'invitations panel loaded')

  desktop.screen.type(desktop.node('desktop-invite-email')!, 'glenn@example.test')
  await desktop.screen.settle()
  desktop.screen.press(desktop.node('desktop-invite-submit')!)
  await desktop.screen.waitFor(() => !!desktop.node('desktop-invite-banner'), 'invite link banner shown')

  desktop.screen.press(desktop.node('desktop-revoke-invite-70')!)
  await desktop.screen.waitFor(() => calls.some(c => c.method === 'DELETE' && c.path === '/api/team/invitations/70'), 'invite revoked')

  await desktop.screen.waitFor(() => !!desktop.node('member-role-2'), 'member role picker rendered')
  desktop.screen.press(desktop.node('member-role-2')!, 'onValueChange', { value: 'admin' })
  await desktop.screen.waitFor(() => calls.some(c => c.method === 'PATCH' && c.path === '/api/team/members/2'), 'member role patched')
  await desktop.screen.settle()

  desktop.screen.press(desktop.node('member-remove-2')!)
  await desktop.screen.settle()
  expect(desktop.node('member-remove-2')?.props.title).toBe('Confirm')
  desktop.screen.press(desktop.node('member-remove-2')!)
  await desktop.screen.waitFor(() => calls.some(c => c.method === 'DELETE' && c.path === '/api/team/members/2'), 'member removed')

  desktop.screen.press(desktop.node('desktop-transfer-preview')!)
  await desktop.screen.waitFor(() => !!desktop.node('desktop-transfer-select-55'), 'transfer candidates shown')
  expect(desktop.node('desktop-transfer-select-56')?.props.disabled).toBe(true)
  desktop.screen.press(desktop.node('desktop-transfer-select-55')!)
  await desktop.screen.waitFor(() => !!desktop.node('desktop-transfer-confirm-55'), 'transfer confirm shown')
  desktop.screen.press(desktop.node('desktop-transfer-confirm-55')!)
  await desktop.screen.waitFor(() => calls.some(c => c.method === 'POST' && c.path === '/api/workspace/transfer'), 'transfer confirmed')
  await desktop.screen.settle()

  expect(calls).toEqual([
    { method: 'POST', path: '/api/team/invitations', body: { email: 'glenn@example.test', role: 'member' } },
    { method: 'DELETE', path: '/api/team/invitations/70', body: null },
    { method: 'PATCH', path: '/api/team/members/2', body: { role: 'admin' } },
    { method: 'DELETE', path: '/api/team/members/2', body: null },
    { method: 'GET', path: '/api/workspace/transfer', body: null },
    { method: 'POST', path: '/api/workspace/transfer', body: { boardId: 55, teamId: 1, confirm: true } },
  ])
  expect(desktop.screen.mutationErrors).toEqual([])
}, 30000)

it('edits watched GitHub orgs and rotates expired tokens on desktop and mobile', async () => {
  const ghState = {
    connected: true,
    account_login: 'glennmichael123',
    watched_orgs: ['stacksjs'],
    auto_sync_enabled: true,
    auto_push_enabled: false,
    sync_prs: true,
    sync_interval_minutes: 5,
    last_sync_status: 'error',
    last_sync_summary: 'GitHub token expired or revoked (HTTP 401). Update your GitHub token in settings.',
    repos: [],
  }
  const desktopCalls: Array<{ method: string, path: string, body: unknown }> = []
  const desktop = launch('Main', {
    api(path, init) {
      const method = init?.method || 'GET'
      const body = init?.body ? JSON.parse(String(init.body)) : null
      if (path.includes('/api/workspace'))
        return { ...workspace, github: ghState }
      if (path === '/api/github/settings' && method === 'PATCH') {
        desktopCalls.push({ method, path, body })
        ghState.watched_orgs = body.watched_orgs
        return { ok: true, watched_orgs: body.watched_orgs }
      }
      if (path === '/api/github/discover' && method === 'POST') {
        desktopCalls.push({ method, path, body })
        return { repos: [] }
      }
      if (path === '/api/github/connect' && method === 'POST') {
        desktopCalls.push({ method, path, body })
        return { ok: true, account_login: 'glennmichael123', repos: [] }
      }
      return undefined
    },
  })

  await desktop.screen.waitFor(() => !!desktop.node('nav-project-1') && !!desktop.node('nav-github'), 'workspace and nav-github ready')
  desktop.screen.press(desktop.node('nav-github')!)
  await desktop.screen.waitFor(() => !!desktop.node('gh-watched-orgs-input') && !!desktop.node('gh-rotate-token-toggle'), 'desktop github controls ready')

  desktop.screen.type(desktop.node('gh-watched-orgs-input')!, 'stacksjs, hqorgs, home-lang, zig-utils')
  await desktop.screen.settle()
  desktop.screen.press(desktop.node('gh-save-orgs-btn')!)
  await desktop.screen.waitFor(() => desktopCalls.some(c => c.path === '/api/github/discover'), 'watched orgs saved and discovered')

  desktop.screen.press(desktop.node('gh-rotate-token-toggle')!)
  await desktop.screen.waitFor(() => !!desktop.node('gh-rotate-token-input'), 'rotate token input visible')
  desktop.screen.type(desktop.node('gh-rotate-token-input')!, 'ghp_rotated_desktop')
  await desktop.screen.settle()
  desktop.screen.press(desktop.node('gh-rotate-token-submit')!)
  await desktop.screen.waitFor(() => desktopCalls.some(c => c.path === '/api/github/connect'), 'desktop token rotated')
  await desktop.screen.settle()

  expect(desktopCalls).toEqual([
    { method: 'PATCH', path: '/api/github/settings', body: { watched_orgs: ['stacksjs', 'hqorgs', 'home-lang', 'zig-utils'] } },
    { method: 'POST', path: '/api/github/discover', body: {} },
    {
      method: 'POST',
      path: '/api/github/connect',
      body: {
        access_token: 'ghp_rotated_desktop',
        watched_orgs: ['stacksjs', 'hqorgs', 'home-lang', 'zig-utils'],
        auto_sync_enabled: true,
        auto_push_enabled: false,
        sync_prs: true,
      },
    },
  ])
  expect(desktop.screen.mutationErrors).toEqual([])

  const mobileCalls: Array<{ method: string, path: string, body: unknown }> = []
  const mobileGh = mountNativeScreen(await getMobileCode(), 'GitHub', {
    platform: 'ios',
    apiBase: profile.url,
    storage: { 'projectshq.native.profiles.v1': JSON.stringify({ activeId: profile.id, profiles: [profile] }) },
    globals: { AbortController, URL },
    api(path, init) {
      const method = init?.method || 'GET'
      const body = init?.body ? JSON.parse(String(init.body)) : null
      if (path.includes('/api/workspace'))
        return { ...workspace, github: ghState }
      if (path === '/api/github/connect' && method === 'POST') {
        mobileCalls.push({ method, path, body })
        return { ok: true, account_login: 'glennmichael123', repos: [] }
      }
      return {}
    },
  })
  open.push(() => mobileGh.unmount())
  await mobileGh.waitFor(() => !!mobileGh.byTestID('mobile-gh-error-banner') && !!mobileGh.byTestID('mobile-gh-rotate-toggle'), 'mobile github error banner ready')
  mobileGh.press(mobileGh.byTestID('mobile-gh-rotate-toggle')!)
  await mobileGh.waitFor(() => !!mobileGh.byTestID('mobile-gh-rotate-token'), 'mobile rotate input visible')
  mobileGh.type(mobileGh.byTestID('mobile-gh-rotate-token')!, 'ghp_rotated_mobile')
  await mobileGh.settle()
  mobileGh.press(mobileGh.byTestID('mobile-gh-rotate-submit')!)
  await mobileGh.waitFor(() => mobileCalls.length === 1, 'mobile token rotated')
  await mobileGh.settle()

  expect(mobileCalls).toEqual([
    {
      method: 'POST',
      path: '/api/github/connect',
      body: {
        access_token: 'ghp_rotated_mobile',
        watched_orgs: ['stacksjs', 'hqorgs', 'home-lang', 'zig-utils'],
        auto_sync_enabled: true,
        auto_push_enabled: false,
        sync_prs: true,
      },
    },
  ])
  expect(mobileGh.mutationErrors).toEqual([])
}, 30000)

it('preserves full WIP limit occupancy under active filters and refreshes on SSE reconnect', async () => {
  const wipColumns = [
    { ...columns[0]!, wip_limit: 1 },
    { ...columns[1]!, wip_limit: 1 },
  ]
  const desktop = launch('Main', {
    api(path) {
      if (path.startsWith('/api/boards/1?'))
        return { board: boards[0], columns: wipColumns, cards, sprints: [] }
      return undefined
    },
  })

  await desktop.screen.waitFor(() => !!desktop.node('nav-board') && !!desktop.node('nav-project-1'), 'board nav ready')
  desktop.screen.press(desktop.node('nav-board')!)
  await desktop.screen.waitFor(() => !!desktop.node('column-wip-1') && !!desktop.node('column-wip-2'), 'WIP badges rendered')

  expect(desktop.node('column-wip-1')?.children.join('')).toBe('2/1')
  expect(desktop.node('column-wip-1')?.props.tooltip).toBe('Limit of 1, over by 1')
  expect(desktop.node('column-wip-2')?.children.join('')).toBe('1/1')
  expect(desktop.node('column-wip-2')?.props.tooltip).toBe('Limit of 1, at limit')

  // Filtering down to a single matching card must keep real column occupancy on WIP badges.
  desktop.screen.type(desktop.node('board-search-input')!, 'Card 10')
  await desktop.screen.waitFor(() => !desktop.node('board-card-11'), 'search filter applied')
  expect(desktop.node('column-wip-1')?.children.join('')).toBe('2/1')
  expect(desktop.node('column-wip-1')?.props.tooltip).toBe('Limit of 1, over by 1')
  expect(desktop.node('column-wip-2')?.children.join('')).toBe('1/1')
  expect(desktop.node('column-wip-2')?.props.tooltip).toBe('Limit of 1, at limit')

  // Going offline and back online triggers SSE disconnect -> connected catch-up refresh.
  const wsBefore = desktop.screen.requests.filter(r => r.includes('/api/workspace')).length
  desktop.screen.setOnline(false)
  for (const s of desktop.screen.streams)
    s.end()
  await desktop.screen.waitFor(() => desktop.screen.texts().includes('Live updates are off') || desktop.screen.streams.every(s => !s.open), 'stream ended offline')
  await Bun.sleep(1650)
  desktop.screen.setOnline(true)
  await desktop.screen.waitFor(
    () => desktop.screen.requests.filter(r => r.includes('/api/workspace')).length > wsBefore,
    'catch-up workspace refresh after SSE reconnect',
    6000,
  )
  expect(desktop.screen.mutationErrors).toEqual([])
}, 30000)

it('switches Rex themes via macOS Settings pickers and drives Software Update via SettingsUpdateRow', async () => {
  const updaterCalls: string[] = []
  let onUpdateStatus: ((status: Record<string, unknown>) => void) | null = null
  const currentStatus = {
    currentVersion: '1.0.0',
    state: 'idle',
    selfUpdating: true,
  }
  const settings = launch('Settings', {
    craft: {
      updater: {
        getStatus: async () => currentStatus,
        onChange: (cb: (status: Record<string, unknown>) => void) => {
          onUpdateStatus = cb
          return () => { onUpdateStatus = null }
        },
        check: async () => {
          updaterCalls.push('check')
          return { currentVersion: '1.0.0', state: 'available', version: '1.0.1', selfUpdating: true }
        },
        install: async () => {
          updaterCalls.push('install')
          return { currentVersion: '1.0.0', state: 'installed', version: '1.0.1', selfUpdating: true }
        },
        relaunch: async () => {
          updaterCalls.push('relaunch')
        },
      },
    },
  })

  await settings.screen.waitFor(() => !!settings.node('light-theme') && !!settings.node('dark-theme'), 'theme pickers mounted')
  expect(settings.node('light-theme')?.props.value).toBe('merino-light')
  expect(settings.node('dark-theme')?.props.value).toBe('ink-meridian')

  // Switching via the keyboard-accessible Picker persists and notifies other windows.
  settings.screen.press(settings.node('light-theme')!, 'onValueChange', { value: 'glacier-mint' })
  settings.screen.press(settings.node('dark-theme')!, 'onValueChange', { value: 'abyssal-trench' })
  await settings.screen.settle()
  expect(settings.screen.stored['projectshq.desktop.theme.light']).toBe('glacier-mint')
  expect(settings.screen.stored['projectshq.desktop.theme.dark']).toBe('abyssal-trench')
  expect(settings.host.sent.some(m => lookFromMessage(m)?.light === 'glacier-mint')).toBe(true)
  expect(settings.host.sent.some(m => lookFromMessage(m)?.dark === 'abyssal-trench')).toBe(true)

  // Software Update row reflects updater status and invokes check -> install -> relaunch.
  const findUpdateAction = (action: string) => settings.screen.find(n => n.props['data-settings-update-action'] === action)
  await settings.screen.waitFor(() => !!findUpdateAction('check'), 'update check button visible')
  settings.screen.press(findUpdateAction('check')!)
  await settings.screen.waitFor(() => !!findUpdateAction('install'), 'update install button visible')
  settings.screen.press(findUpdateAction('install')!)
  await settings.screen.waitFor(() => !!findUpdateAction('relaunch'), 'update relaunch button visible')
  settings.screen.press(findUpdateAction('relaunch')!)
  await settings.screen.settle()

  // Live host status updates propagate cleanly too.
  onUpdateStatus?.({ currentVersion: '1.0.1', state: 'current', selfUpdating: true })
  await settings.screen.settle()

  expect(updaterCalls).toEqual(['check', 'install', 'relaunch'])
  expect(settings.screen.mutationErrors).toEqual([])
}, 30000)

it('edits watched GitHub orgs on mobile and manages PATs, team invitations, and board transfers in mobile Settings', async () => {
  const compiledMobile = await getMobileCode()
  const ghCalls: Array<{ method: string, path: string, body: unknown }> = []
  let watchedOrgs = ['stacksjs', 'hqorgs']
  const mobileGh = mountNativeScreen(compiledMobile, 'GitHub', {
    platform: 'ios',
    apiBase: profile.url,
    storage: { 'projectshq.native.profiles.v1': JSON.stringify({ activeId: profile.id, profiles: [profile] }) },
    globals: { AbortController, URL },
    api(path, init) {
      const method = init?.method || 'GET'
      const body = init?.body ? JSON.parse(String(init.body)) : null
      if (path.includes('/api/workspace')) {
        return {
          ...workspace,
          github: {
            connected: true,
            account_login: 'glennmichael123',
            auto_sync_enabled: true,
            auto_push_enabled: true,
            sync_prs: false,
            watched_orgs: watchedOrgs,
            repos: [],
          },
        }
      }
      if (path === '/api/github/settings' && method === 'PATCH') {
        ghCalls.push({ method, path, body })
        watchedOrgs = Array.isArray((body as { watched_orgs?: string[] })?.watched_orgs) ? (body as { watched_orgs: string[] }).watched_orgs : watchedOrgs
        return { ok: true }
      }
      return {}
    },
  })
  open.push(() => mobileGh.unmount())
  await mobileGh.waitFor(() => !!mobileGh.byTestID('mobile-gh-watched-orgs-input') && !!mobileGh.byTestID('mobile-gh-save-orgs'), 'mobile watched orgs ready')
  mobileGh.type(mobileGh.byTestID('mobile-gh-watched-orgs-input')!, 'stacksjs, hqorgs, home-lang, zig-utils')
  await mobileGh.settle()
  mobileGh.press(mobileGh.byTestID('mobile-gh-save-orgs')!)
  await mobileGh.waitFor(() => ghCalls.length === 1, 'mobile watched orgs saved')
  await mobileGh.settle()
  expect(ghCalls).toEqual([
    {
      method: 'PATCH',
      path: '/api/github/settings',
      body: { watched_orgs: ['stacksjs', 'hqorgs', 'home-lang', 'zig-utils'] },
    },
  ])
  expect(mobileGh.mutationErrors).toEqual([])

  const settingsCalls: Array<{ method: string, path: string, body: unknown }> = []
  let tokens = [{ id: 10, name: 'CLI Token', scopes: ['read', 'write'], expires_at: null, created_at: '2026-12-28T00:00:00Z' }]
  let invitations = [{ id: 20, team_id: 1, email: 'pending@example.test', role: 'member', status: 'pending', expires_at: null, created_at: '2026-12-28T00:00:00Z' }]
  const copied: string[] = []
  const mobileSettings = mountNativeScreen(compiledMobile, 'Settings', {
    platform: 'ios',
    apiBase: profile.url,
    storage: { 'projectshq.native.profiles.v1': JSON.stringify({ activeId: profile.id, profiles: [profile] }) },
    globals: { AbortController, URL },
    capabilities: ['clipboard'],
    native(mod, method, args) {
      if (mod === 'Clipboard' && method === 'write') {
        copied.push(String(args[0] ?? ''))
        return true
      }
      return undefined
    },
    api(path, init) {
      const method = init?.method || 'GET'
      const body = init?.body ? JSON.parse(String(init.body)) : null
      if (path === '/api/workspace' || path.startsWith('/api/workspace?'))
        return workspace
      if (path === '/api/version')
        return { name: 'ProjectsHQ', version: '1.0.0', releaseSha: '58d48dc', environment: 'production', minDesktopVersion: '1.0.0' }
      if (path === '/api/me/tokens' && method === 'GET')
        return { tokens }
      if (path === '/api/me/tokens' && method === 'POST') {
        settingsCalls.push({ method, path, body })
        tokens = [...tokens, { id: 11, name: (body as { name: string }).name, scopes: ['read', 'write'], expires_at: '2027-03-29', created_at: '2026-12-29T00:00:00Z' }]
        return { token: { id: 11, name: (body as { name: string }).name, scopes: ['read', 'write'], expires_at: '2027-03-29', access_token: 'phq_mobile_secret', token_type: 'Bearer' } }
      }
      if (path === '/api/me/tokens/10' && method === 'DELETE') {
        settingsCalls.push({ method, path, body })
        tokens = tokens.filter(t => t.id !== 10)
        return { ok: true, id: 10 }
      }
      if (path === '/api/team/invitations' && method === 'GET')
        return { invitations }
      if (path === '/api/team/invitations' && method === 'POST') {
        settingsCalls.push({ method, path, body })
        const created = { id: 21, team_id: 1, email: (body as { email: string }).email, role: (body as { role: string }).role, status: 'pending', expires_at: null, created_at: '2026-12-29T00:00:00Z' }
        invitations = [...invitations, created]
        return { invitation: created, invite_token: 'tok_mobile', invite_url: 'https://projectshq.org/invite/tok_mobile' }
      }
      if (path === '/api/team/invitations/20' && method === 'DELETE') {
        settingsCalls.push({ method, path, body })
        invitations = invitations.filter(i => i.id !== 20)
        return { ok: true, id: 20 }
      }
      if (path === '/api/workspace/transfer' && method === 'GET')
        return { teamId: 1, teamName: 'Acme', boards: [{ id: 88, name: 'Personal Backlog', card_count: 5, eligible: true }] }
      if (path === '/api/workspace/transfer' && method === 'POST') {
        settingsCalls.push({ method, path, body })
        return { ok: true, boardId: 88, teamId: 1 }
      }
      return {}
    },
  })
  open.push(() => mobileSettings.unmount())

  await mobileSettings.waitFor(() => !!mobileSettings.byTestID('mobile-pat-revoke-10') && !!mobileSettings.byTestID('mobile-invite-revoke-20'), 'mobile PAT and Team Admin hydrated')

  // Mint PAT and revoke old PAT (two-tap confirm).
  mobileSettings.type(mobileSettings.byTestID('mobile-pat-name')!, 'iOS Dogfood')
  await mobileSettings.settle()
  mobileSettings.press(mobileSettings.byTestID('mobile-pat-mint')!)
  await mobileSettings.waitFor(() => !!mobileSettings.byTestID('mobile-pat-revoke-11'), 'new mobile PAT minted')
  mobileSettings.press(mobileSettings.byTestID('mobile-pat-revoke-10')!)
  await mobileSettings.settle()
  mobileSettings.press(mobileSettings.byTestID('mobile-pat-revoke-10')!)
  await mobileSettings.waitFor(() => !mobileSettings.byTestID('mobile-pat-revoke-10'), 'old mobile PAT revoked')

  // Create admin invite and revoke pending invite.
  mobileSettings.type(mobileSettings.byTestID('mobile-invite-email')!, 'chris@stacksjs.com')
  mobileSettings.press(mobileSettings.byTestID('mobile-invite-role-admin')!)
  await mobileSettings.settle()
  mobileSettings.press(mobileSettings.byTestID('mobile-invite-submit')!)
  await mobileSettings.waitFor(() => !!mobileSettings.byTestID('mobile-invite-banner') && !!mobileSettings.byTestID('mobile-invite-revoke-21'), 'mobile invite banner and refreshed list shown')
  mobileSettings.press(mobileSettings.byTestID('mobile-invite-revoke-20')!)
  await mobileSettings.waitFor(() => !mobileSettings.byTestID('mobile-invite-revoke-20'), 'old mobile invite revoked')

  // Preview and confirm personal board transfer.
  mobileSettings.press(mobileSettings.byTestID('mobile-transfer-preview')!)
  await mobileSettings.waitFor(() => !!mobileSettings.byTestID('mobile-transfer-confirm-88'), 'mobile transfer preview loaded')
  mobileSettings.press(mobileSettings.byTestID('mobile-transfer-confirm-88')!)
  await mobileSettings.waitFor(() => settingsCalls.some(c => c.path === '/api/workspace/transfer' && c.method === 'POST'), 'mobile transfer confirmed')
  await mobileSettings.settle()

  expect(copied).toEqual(['phq_mobile_secret', 'https://projectshq.org/invite/tok_mobile'])
  expect(settingsCalls).toEqual([
    { method: 'POST', path: '/api/me/tokens', body: { name: 'iOS Dogfood', expires_in_days: 90 } },
    { method: 'DELETE', path: '/api/me/tokens/10', body: null },
    { method: 'POST', path: '/api/team/invitations', body: { email: 'chris@stacksjs.com', role: 'admin' } },
    { method: 'DELETE', path: '/api/team/invitations/20', body: null },
    { method: 'POST', path: '/api/workspace/transfer', body: { boardId: 88, teamId: 1, confirm: true } },
  ])
  expect(mobileSettings.mutationErrors).toEqual([])
}, 30000)

it('opens Settings directly to the requested pane, defers Accounts network calls, and dresses Settings with Glass/Classic parity', async () => {
  const settings = launch('Settings', {
    params: { pane: 'interface' },
    api(path) {
      if (path.includes('/api/me/tokens'))
        return { tokens: [] }
      if (path.includes('/api/version'))
        return { version: '1.0.0' }
      return undefined
    },
  })
  await settings.screen.waitFor(() => !!settings.node('interface-style'), 'interface controls ready')
  const titleNode = settings.screen.find(n => n.props['data-settings-title'] !== undefined)
  expect(titleNode?.props.text ?? titleNode?.children.join('')).toBe('Interface')
  // Opening directly to Interface must not fire Accounts network calls.
  expect(settings.screen.requests.filter(r => r.includes('/api/me/tokens') || r.includes('/api/version') || r.includes('/api/workspace'))).toEqual([])

  // Switching Glass -> Classic updates the Settings window's own pane fill to match Rex.app.
  const detail = () => settings.screen.find(n => n.props['data-settings-detail'] !== undefined)
  const glassPaneBg = detail()?.style.backgroundColor
  settings.screen.press(settings.node('interface-style')!, 'onValueChange', { value: 'classic' })
  await settings.screen.settle()
  const classicPaneBg = detail()?.style.backgroundColor
  expect(classicPaneBg).not.toBe(glassPaneBg)

  // Switching to Accounts hydrates workspace, PATs, and server version on demand.
  const accountsItem = settings.screen.find(n => n.props['data-settings-item'] === 'workspaces')!
  settings.screen.press(accountsItem)
  await settings.screen.waitFor(
    () => settings.screen.requests.some(r => r.includes('/api/me/tokens')) && settings.screen.requests.some(r => r.includes('/api/version')),
    'Accounts pane hydrated on demand',
  )
  expect(settings.screen.mutationErrors).toEqual([])
}, 30000)

it('warms secondary desktop views and recent projects during the launch splash window', async () => {
  const { screen, node } = launch('Main', {
    api(path) {
      if (path.includes('/api/me/inbox') || path.includes('/api/inbox'))
        return { items: [] }
      if (path.includes('my-issues') || path.includes('/api/me/issues'))
        return { cards: [], counts: { assigned: 0, created: 0, activity: 0 } }
      if (path.includes('/api/boards/2'))
        return website
      return undefined
    },
  })
  await screen.waitFor(() => !!node('nav-project-2'), 'initial workspace mounted')
  // During the launch splash window, warming kicks off promptly (< 800ms) instead of idling 1200ms.
  await screen.waitFor(
    () => screen.requests.some(r => r.includes('/api/boards/2')) && screen.requests.some(r => r.includes('/api/team/boards')),
    'secondary views and next project warmed during launch splash',
    2500,
  )
  expect(screen.mutationErrors).toEqual([])
}, 30000)
