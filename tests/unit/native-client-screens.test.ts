import { compileNativeBundle } from '@stacksjs/stx/native'
import { mountNativeScreen, status } from '@stacksjs/stx/native/testing'
import { expect, it } from 'bun:test'

const profile = { id: 'test', name: 'Test', token: 'sample', url: 'https://example.test', email: 'test@example.test', activeBoardId: 1 }
const board = { id: 1, name: 'My board', color: '#3366ff', workspace_id: 1, slug: 'test', key_prefix: 'APP' }
const columns = [{ id: 1, name: 'Todo', board_id: 1, slug: 'todo', position: 1 }]
const cards = [10, 11].map(id => ({
  id,
  title: `Example card ${id}`,
  card_type: 'task',
  priority: 'low',
  position: id,
  column_id: 1,
  board_id: 1,
  card_key: `APP-${id}`,
  revision: 2,
  description: 'x'.repeat(240),
}))
const workspace = {
  workspace: { id: 1, name: 'Workspace', slug: 'ws' },
  boards: [board],
  user: { id: 1, name: 'Example', email: 'test@example.test' },
  stats: { totalCards: 2, openCards: 2, doneCards: 0, urgentOpen: 0, inProgressCards: 0, githubSyncedCards: 0, syncedReposCount: 0, totalReposCount: 0 },
  github: { connected: false, repos: [] },
  activities: [],
  priorityBreakdown: [],
}

it('renders the desktop board and binds saves to the current full card only', async () => {
  const bundle = await compileNativeBundle({ screens: { Main: 'resources/native/desktop/Main.stx' }, root: process.cwd() })
  const patches: Array<{ path: string, body: unknown }> = []
  let command: (id: string) => void = () => {}
  let sync: (message: { type: string, reason: string }) => void = () => {}
  const late = Promise.withResolvers<void>()
  let legacy = false
  // The host reports unsupported hover effects once per node. Keep one warning per style.
  const warnings = new Set<string>()
  const screenConsole = {
    ...console,
    warn(message: string, ...args: unknown[]) {
      const key = String(message).replace(/n[0-9]+:/, 'node:')
      if (!warnings.has(key))
        console.warn(message, ...args)
      warnings.add(key)
    },
  }
  const screen = mountNativeScreen(bundle.code, 'Main', {
    platform: 'macos',
    viewportWidth: 940,
    apiBase: profile.url,
    storage: { 'projectshq.native.profiles.v1': JSON.stringify({ activeId: profile.id, profiles: [profile] }) },
    globals: { AbortController, URL, console: screenConsole },
    craft: {
      desktop: {
        onCommand(handler: typeof command) { command = handler },
        onMessage(handler: typeof sync) { sync = handler },
      },
    },
    async api(path, init) {
      if (path.includes('/api/workspace'))
        return workspace
      if (path.includes('/api/boards/'))
        return { board, columns, cards, sprints: [] }
      if (legacy)
        return { card: { ...cards[0], revision: undefined, description: 'Older server' }, comments: [], checklists: [] }
      if (path.endsWith('/10'))
        await late.promise
      if (init.method === 'PATCH')
        patches.push({ path, body: typeof init.body === 'string' ? JSON.parse(init.body) : init.body })
      return { card: { ...cards[path.endsWith('/10') ? 0 : 1], description: 'x'.repeat(1000) }, comments: [], checklists: [] }
    },
  })
  try {
    await screen.waitFor(() => screen.texts().includes('My board'), 'active board')
    expect(screen.byTestID('quick-capture-priority')?.type).toBe('Picker')
    expect(screen.byTestID('quick-capture-type')?.type).toBe('Picker')
    screen.stored['projectshq.native.defaultPriority.v1'] = 'low'
    sync({ type: 'projectshq:sync', reason: 'priority-default' })
    await screen.settle()
    expect(screen.byTestID('quick-capture-priority')?.props.value).toBe('low')
    screen.press(screen.byTestID('nav-board')!)
    const card = (id: number) => screen.find(n => String(n.props.accessibilityLabel).startsWith(`APP-${id},`))
    await screen.waitFor(() => !!card(10), 'first card')
    expect(screen.byTestID('board-search-input')?.props.type).toBe('search')
    screen.press(screen.byTestID('new-card-btn')!)
    await screen.settle()
    expect(screen.byTestID('composer-priority')?.type).toBe('SegmentedControl')
    expect(screen.byTestID('composer-type')?.type).toBe('SegmentedControl')
    expect(screen.byTestID('composer-priority')?.props.value).toBe('low')
    screen.press(screen.byTestID('composer-priority')!, 'onValueChange', { value: 'high', index: 1 })
    await screen.settle()
    sync({ type: 'projectshq:sync', reason: 'dock-badge' })
    await screen.settle()
    expect(screen.byTestID('composer-priority')?.props.value).toBe('high')
    screen.press(screen.byTestID('new-card-btn')!)
    await screen.settle()
    screen.press(card(10)!)
    await screen.waitFor(() => screen.requests.includes('GET /api/cards/10'), 'slow card')
    expect(screen.find(n => n.props.accessibilityLabel === 'Save Changes')).toBeUndefined()
    screen.press(card(11)!)
    await screen.waitFor(() => !!screen.byTestID('inspector-title-input'), 'second card')
    late.resolve()
    await screen.settle()
    const title = screen.byTestID('inspector-title-input')!
    expect(title.props.value).toBe('Example card 11')
    expect(screen.byTestID('inspector-priority')?.type).toBe('SegmentedControl')
    expect(screen.byTestID('inspector-type')?.type).toBe('SegmentedControl')
    expect(screen.byTestID('inspector-desc-input')?.props.multiline).toBe(true)
    expect(screen.byTestID('inspector-desc-input')?.props.value).toHaveLength(1000)
    screen.type(title, 'New title')
    await screen.settle()
    const save = screen.find(n => n.props.accessibilityLabel === 'Save Changes')!
    screen.press(save)
    screen.press(save)
    await screen.settle()
    expect(patches).toEqual([{ path: '/api/cards/11', body: { revision: 2, title: 'New title', skip_github_push: false } }])
    command('new-card')
    await screen.settle()
    expect(screen.byTestID('composer-title-input')).toBeUndefined()
    command('close-overlay')
    await screen.settle()
    expect(screen.byTestID('card-inspector')).toBeUndefined()
    legacy = true
    screen.press(card(10)!)
    await screen.waitFor(() => screen.texts().includes('Older server'), 'read-only card from a pre-revision server')
    expect(screen.byTestID('inspector-title-input')).toBeUndefined()
    expect(screen.byTestID('inspector-save-btn')).toBeUndefined()
    screen.press(screen.find(n => n.props.accessibilityLabel === 'Close card inspector')!)
    await screen.settle()
    screen.press(screen.byTestID('nav-list')!)
    await screen.settle()
    const checkbox = screen.find(n => n.type === 'Checkbox' && n.props.accessibilityLabel === 'Select APP-10 for bulk action')
    screen.press(checkbox!, 'onValueChange', { value: true })
    await screen.settle()
    expect(screen.byTestID('bulk-action-bar')).toBeDefined()
    expect(screen.mutationErrors).toHaveLength(0)
  }
  finally {
    late.resolve()
    screen.unmount()
  }
}, 30000)

it('restores rejected inspector selections without losing a draft or changing the next card', async () => {
  const bundle = await compileNativeBundle({ screens: { Main: 'resources/native/desktop/Main.stx' }, root: process.cwd() })
  const delayed = Promise.withResolvers<void>()
  const screen = mountNativeScreen(bundle.code, 'Main', {
    platform: 'macos',
    apiBase: profile.url,
    storage: { 'projectshq.native.profiles.v1': JSON.stringify({ activeId: profile.id, profiles: [profile] }) },
    globals: { AbortController, URL },
    async api(path, init) {
      if (path.includes('/api/workspace'))
        return workspace
      if (path.includes('/api/boards/'))
        return { board, columns, cards, sprints: [] }
      if (init.method === 'PATCH') {
        const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body
        if (body.card_type)
          await delayed.promise
        return status(422, { error: 'Change rejected' })
      }
      return { card: cards[path.endsWith('/10') ? 0 : 1], comments: [], checklists: [] }
    },
  })
  try {
    await screen.waitFor(() => screen.texts().includes('My board'), 'workspace')
    screen.press(screen.byTestID('nav-board')!)
    const card = (id: number) => screen.find(n => String(n.props.accessibilityLabel).startsWith(`APP-${id},`))
    await screen.waitFor(() => !!card(10), 'board')
    screen.press(card(10)!)
    await screen.waitFor(() => !!screen.byTestID('inspector-priority'), 'editable card')
    screen.type(screen.byTestID('inspector-title-input')!, 'Draft title')
    screen.press(screen.byTestID('inspector-priority')!, 'onValueChange', { value: 'urgent', index: 0 })
    await screen.settle()
    expect(screen.requests).toContain('PATCH /api/cards/10')
    expect(screen.byTestID('inspector-priority')?.props.value).toBe('low')
    expect(screen.byTestID('inspector-title-input')?.props.value).toBe('Draft title')
    screen.press(screen.byTestID('inspector-type')!, 'onValueChange', { value: 'bug', index: 1 })
    await screen.settle()
    expect(screen.byTestID('inspector-type')?.props.value).toBe('bug')
    expect(screen.byTestID('inspector-save-btn')?.props.disabled).toBe(true)
    screen.press(card(11)!)
    await screen.waitFor(() => screen.byTestID('inspector-title-input')?.props.value === 'Example card 11', 'second card')
    delayed.resolve()
    await screen.settle()
    expect(screen.byTestID('inspector-type')?.props.value).toBe('task')
    expect(screen.mutationErrors).toHaveLength(0)
  }
  finally {
    delayed.resolve()
    screen.unmount()
  }
}, 30000)

it('shows GitHub publishing choices and assigns a card beyond the first five members', async () => {
  const bundle = await compileNativeBundle({ screens: { Main: 'resources/native/desktop/Main.stx' }, root: process.cwd() })
  const members = Array.from({ length: 6 }, (_, i) => ({ user_id: i + 1, name: 'Member ' + (i + 1), status: 'active' }))
  const repo = 'team/example'
  const linked = { ...board, github_repo_full_name: repo, card_count: 2, open_count: 2 }
  const created: unknown[] = []
  const updates: unknown[] = []
  let issue = { ...cards[0]!, github_issue_number: 1, github_repo: repo }
  const screen = mountNativeScreen(bundle.code, 'Main', {
    platform: 'macos',
    apiBase: profile.url,
    storage: { 'projectshq.native.profiles.v1': JSON.stringify({ activeId: profile.id, profiles: [profile] }) },
    globals: { AbortController, URL },
    api(path, init) {
      if (path.includes('/api/workspace'))
        return { ...workspace, team: { id: 1, name: 'Team', members }, boards: [linked], github: { connected: true, repos: [{ full_name: repo, sync_enabled: true }] } }
      if (path.includes('/api/team/boards'))
        return { members: [] }
      if (path.endsWith('/move'))
        return status(422, { error: 'Cannot move card' })
      if (init.method === 'POST') {
        created.push(typeof init.body === 'string' ? JSON.parse(init.body) : init.body)
        return { card: { ...cards[0], id: 12, card_key: 'APP-12' } }
      }
      if (path.includes('/api/boards/'))
        return { board: linked, columns: [...columns, { id: 2, name: 'Done', board_id: 1, slug: 'done', position: 2 }], cards, sprints: [{ id: 4, name: 'Next sprint', status: 'planned' }] }
      if (init.method === 'PATCH') {
        const patch = typeof init.body === 'string' ? JSON.parse(init.body) : init.body
        updates.push(patch)
        issue = { ...issue, ...patch, revision: issue.revision + 1 }
      }
      return { card: issue, comments: [], checklists: [] }
    },
  })
  try {
    await screen.waitFor(() => screen.texts().includes('My board'), 'quick capture')
    expect(screen.texts()).toContain('Post to team/example')
    screen.viewport(940, 600)
    await screen.settle()
    expect(screen.byTestID('pulse-row-1')).toBeDefined()
    expect(screen.byTestID('priority-row-1')).toBeDefined()
    screen.press(screen.byTestID('nav-board')!)
    await screen.settle()
    screen.press(screen.find(n => String(n.props.accessibilityLabel).startsWith('APP-10,'))!)
    await screen.waitFor(() => !!screen.byTestID('inspector-title-input'), 'GitHub card')
    expect(screen.texts()).toContain('Skip GitHub for this edit')
    expect(screen.texts()).toContain('Also post to GitHub')
    screen.press(screen.byTestID('inspector-column')!, 'onValueChange', { value: '2', index: 1 })
    await screen.settle()
    expect(screen.requests).toContain('POST /api/cards/10/move')
    expect(screen.byTestID('inspector-column')?.props.value).toBe('1')
    screen.press(screen.byTestID('inspector-assignee')!, 'onValueChange', { value: '6', index: 6 })
    await screen.settle()
    screen.press(screen.byTestID('inspector-sprint')!, 'onValueChange', { value: '4', index: 1 })
    await screen.settle()
    screen.press(screen.find(n => n.type === 'Checkbox' && n.props.accessibilityLabel === 'Skip GitHub for this edit')!, 'onValueChange', { value: true })
    screen.type(screen.byTestID('inspector-title-input')!, 'Local edit')
    await screen.settle()
    screen.press(screen.byTestID('inspector-save-btn')!)
    await screen.settle()
    expect(updates).toEqual([
      { revision: 2, assignee_user_id: 6, assignee_name: 'Member 6' },
      { revision: 3, sprint_id: 4 },
      { revision: 4, title: 'Local edit', skip_github_push: true },
    ])
    screen.press(screen.find(n => n.props.accessibilityLabel === 'Close card inspector')!)
    await screen.settle()
    screen.press(screen.byTestID('nav-team')!)
    await screen.settle()
    expect(screen.byTestID('team-row-2')).toBeDefined()
    screen.viewport(1260, 800)
    await screen.settle()
    expect(screen.byTestID('team-row-2')).toBeUndefined()
    expect(screen.byTestID('team-row-1')).toBeDefined()
    screen.press(screen.byTestID('team-focus')!, 'onValueChange', { value: '6', index: 6 })
    await screen.settle()
    expect(screen.byTestID('team-row-1')).toBeUndefined()
    expect(screen.byTestID('team-quick-assignee')?.props.value).toBe('6')
    screen.press(screen.byTestID('team-focus')!, 'onValueChange', { value: 'all', index: 0 })
    await screen.settle()
    const picker = screen.byTestID('team-quick-assignee')!
    expect(picker.props.options).toContainEqual({ label: 'Member 6', value: '6' })
    screen.press(picker, 'onValueChange', { value: '6', index: 5 })
    screen.type(screen.byTestID('team-quick-input')!, 'Sixth member')
    await screen.settle()
    screen.press(screen.byTestID('team-quick-submit')!)
    await screen.settle()
    expect(created).toEqual([expect.objectContaining({ title: 'Sixth member', assignee_user_id: 6, assignee_name: 'Member 6' })])
    screen.press(screen.byTestID('nav-overview')!)
    await screen.settle()
    expect(screen.texts()).toContain('3 open cards')
    expect(screen.find(n => n.props.accessibilityLabel === 'Open board My board, 3 open cards')).toBeDefined()
    expect(screen.mutationErrors).toHaveLength(0)
  }
  finally {
    screen.unmount()
  }
}, 30000)

it('restores a failed mobile checklist toggle and offers a retry', async () => {
  const bundle = await compileNativeBundle({ screens: { Boards: 'resources/native/mobile/Boards.stx' }, root: process.cwd() })
  let attempts = 0
  const screen = mountNativeScreen(bundle.code, 'Boards', {
    platform: 'ios',
    apiBase: profile.url,
    storage: { 'projectshq.native.profiles.v1': JSON.stringify({ activeId: profile.id, profiles: [profile] }) },
    globals: { AbortController, URL },
    api(path) {
      if (path.includes('/api/workspace'))
        return workspace
      if (path.includes('/api/boards/'))
        return { board, columns, cards, sprints: [] }
      if (path.includes('/api/checklists/'))
        return ++attempts === 1 ? status(503, { error: 'Offline' }) : { ok: true }
      return { card: cards[0], checklists: [{ id: 35, card_id: 10, title: 'Check it', is_completed: false }], comments: [] }
    },
  })
  try {
    await screen.waitFor(() => !!screen.byTestID('card-10'), 'mobile card')
    screen.press(screen.byTestID('card-10')!)
    await screen.waitFor(() => !!screen.byTestID('check-35'), 'checklist item')
    screen.press(screen.byTestID('check-35')!)
    await screen.waitFor(() => screen.texts().includes('Checklist change failed. Tap to retry.'), 'rollback')
    expect(screen.texts()).toContain('[ ]')
    screen.press(screen.byTestID('check-35')!)
    await screen.settle()
    expect(screen.texts()).toContain('[x]')
    expect(attempts).toBe(2)
    expect(screen.mutationErrors).toHaveLength(0)
  }
  finally {
    screen.unmount()
  }
}, 30000)

it('keeps the second mobile card and its comment draft open when an earlier priority request fails', async () => {
  const bundle = await compileNativeBundle({ screens: { Boards: 'resources/native/mobile/Boards.stx' }, root: process.cwd() })
  const delayed = Promise.withResolvers<void>()
  const reads: string[] = []
  let updating = false
  const screen = mountNativeScreen(bundle.code, 'Boards', {
    platform: 'ios',
    apiBase: profile.url,
    storage: { 'projectshq.native.profiles.v1': JSON.stringify({ activeId: profile.id, profiles: [profile] }) },
    globals: { AbortController, URL },
    async api(path, init) {
      if (path.includes('/api/workspace'))
        return workspace
      if (path.includes('/api/boards/'))
        return { board, columns, cards, sprints: [] }
      if (init.method === 'PATCH') {
        updating = true
        await delayed.promise
        return status(409, { error: 'Conflict' })
      }
      reads.push(path)
      return { card: cards[path.endsWith('/10') ? 0 : 1], checklists: [], comments: [] }
    },
  })
  try {
    const comment = () => screen.find(n => n.props.placeholder === 'Add comment...')
    await screen.waitFor(() => !!screen.byTestID('card-10'), 'mobile board')
    screen.press(screen.byTestID('card-10')!)
    await screen.waitFor(() => !!comment(), 'first card')
    screen.press(screen.find(n => n.children.some(c => typeof c !== 'string' && c.children.includes('urgent')))!)
    await screen.waitFor(() => updating, 'delayed priority change')
    screen.press(screen.byTestID('card-11')!)
    await screen.waitFor(() => reads.length === 2 && !!comment(), 'second card')
    screen.type(comment()!, 'Only for card 11')
    delayed.resolve()
    await screen.settle()
    expect(reads).toEqual(['/api/cards/10', '/api/cards/11'])
    expect(comment()?.props.value).toBe('Only for card 11')
    expect(screen.mutationErrors).toHaveLength(0)
  }
  finally {
    delayed.resolve()
    screen.unmount()
  }
}, 30000)

for (const [name, platform, path] of [
  ['Main', 'macos', 'resources/native/desktop/Main.stx'],
  ['Boards', 'ios', 'resources/native/mobile/Boards.stx'],
] as const) {
  it(`navigates projects inside a team and switches teams without sharing board data on ${platform}`, async () => {
    const bundle = await compileNativeBundle({ screens: { [name]: path }, root: process.cwd() })
    const teams = [{ id: 1, name: 'Design' }, { id: 2, name: 'Engineering' }]
    const boards = [
      { ...board, id: 4, member_user_id: 7, name: 'Personal', open_count: 20 },
      board,
      { ...board, id: 2, name: 'Website' },
      { ...board, workspace_id: 2, id: 3, name: 'Mobile' },
    ]
    const screen = mountNativeScreen(bundle.code, name, {
      platform,
      apiBase: profile.url,
      storage: { 'projectshq.native.profiles.v1': JSON.stringify({ activeId: profile.id, profiles: [profile] }) },
      globals: { AbortController, URL },
      api(path, init) {
        const id = Number(new Headers(init.headers).get('X-ProjectsHQ-Team')) || 1
        const team = teams[id - 1]!
        if (path.includes('/api/workspace'))
          return { ...workspace, workspace: { ...workspace.workspace, id }, team: { ...team, members: [] }, teams, boards: boards.filter(b => b.workspace_id === id) }
        const project = boards.find(b => path.includes('/boards/' + b.id) && b.workspace_id === id)
        return project ? { board: project, columns: [], cards: [], sprints: [] } : status(404, { error: 'Wrong team' })
      },
    })
    try {
      await screen.waitFor(() => !!screen.byTestID('project-2'), 'second project in the team')
      expect(screen.byTestID('board-switcher')).toBeUndefined()
      expect(screen.byTestID('project-4')).toBeUndefined()
      expect(screen.requests.some(p => p.includes('/boards/4'))).toBe(false)
      screen.press(screen.byTestID('project-2')!)
      await screen.waitFor(() => screen.requests.some(p => p.includes('/boards/2')), 'website')
      screen.press(screen.byTestID('team-switcher')!)
      await screen.waitFor(() => !!screen.byTestID('select-team-2'), 'team menu')
      screen.press(screen.byTestID('select-team-2')!)
      await screen.waitFor(() => !!screen.byTestID('project-3'), 'engineering projects')
      await screen.waitFor(() => screen.requests.some(p => p.includes('/boards/3')), 'mobile')
      expect(screen.byTestID('project-2')).toBeUndefined()
      expect(screen.mutationErrors).toHaveLength(0)
    }
    finally {
      screen.unmount()
    }
  }, 30000)
}

it('uses the packaged Mac icon on the sign-in and accounts screens', async () => {
  const screens = { Main: 'resources/native/desktop/Main.stx', Settings: 'resources/native/desktop/Settings.stx' }
  const bundle = await compileNativeBundle({ screens, root: process.cwd() })
  for (const [name, id] of [['Main', 'auth-app-icon'], ['Settings', 'accounts-app-icon']] as const) {
    const screen = mountNativeScreen(bundle.code, name, { platform: 'macos', globals: { AbortController, URL } })
    try {
      expect(screen.byTestID(id)?.props.source).toBe('bundle://AppIcon.icns')
      if (name === 'Settings') {
        expect(screen.byTestID('settings-refresh')?.type).toBe('SegmentedControl')
        expect(screen.byTestID('settings-priority')?.type).toBe('SegmentedControl')
        screen.press(screen.byTestID('settings-refresh')!, 'onValueChange', { value: '0', index: 0 })
        screen.press(screen.byTestID('settings-priority')!, 'onValueChange', { value: 'high', index: 1 })
        await screen.settle()
        expect(screen.stored['projectshq.native.refreshIntervalSec.v1']).toBe('0')
        expect(screen.stored['projectshq.native.defaultPriority.v1']).toBe('high')
      }
    }
    finally {
      screen.unmount()
    }
  }
}, 30000)

it('keeps sign-in errors inside the form and clears them on dismissal or mode change', async () => {
  const bundle = await compileNativeBundle({ screens: { Main: 'resources/native/desktop/Main.stx' }, root: process.cwd() })
  const screen = mountNativeScreen(bundle.code, 'Main', { platform: 'macos', globals: { AbortController, URL } })
  try {
    expect(screen.byTestID('auth-email-input')?.type).toBe('TextInput')
    expect(screen.byTestID('auth-password-input')?.props.type).toBe('password')
    expect(screen.byTestID('auth-submit-btn')?.type).toBe('Button')
    expect(screen.byTestID('auth-mode')?.type).toBe('SegmentedControl')
    for (const action of ['dismiss', 'register', 'login']) {
      screen.press(screen.byTestID('auth-mode')!, 'onValueChange', { value: 'token', index: 2 })
      await screen.settle()
      expect(screen.byTestID('auth-token-input')?.props.type).toBe('password')
      screen.press(screen.byTestID('auth-submit-btn')!)
      await screen.waitFor(() => !!screen.byTestID('auth-error'), 'inline error')
      expect(screen.byTestID('auth-error')?.props.accessibilityLabel).toBe('Access token is required')
      expect(screen.byTestID('error-banner')).toBeUndefined()
      if (action === 'dismiss')
        screen.press(screen.byTestID('dismiss-auth-error')!)
      else
        screen.press(screen.byTestID('auth-mode')!, 'onValueChange', { value: action, index: action === 'register' ? 1 : 0 })
      await screen.settle()
      expect(screen.byTestID('auth-error')).toBeUndefined()
    }
    expect(screen.mutationErrors).toHaveLength(0)
  }
  finally {
    screen.unmount()
  }
}, 30000)
