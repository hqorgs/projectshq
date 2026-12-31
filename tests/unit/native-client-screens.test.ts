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
        return { board, columns, cards: [{ ...cards[0], due_date: '2020-10-09', labels: ['Release', 'Desktop'] }, cards[1]], sprints: [] }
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
    expect(screen.byTestID('detail-split')?.type).toBe('SplitView')
    screen.press(screen.byTestID('toggle-sidebar')!)
    await screen.settle()
    expect(screen.byTestID('sidebar')).toBeUndefined()
    screen.press(screen.byTestID('show-sidebar')!)
    await screen.settle()
    expect(screen.byTestID('sidebar')).toBeDefined()
    expect(screen.byTestID('quick-capture-priority')?.type).toBe('Picker')
    expect(screen.byTestID('quick-capture-type')?.type).toBe('Picker')
    screen.stored['projectshq.native.defaultPriority.v1'] = 'low'
    sync({ type: 'projectshq:sync', reason: 'priority-default' })
    await screen.settle()
    expect(screen.byTestID('quick-capture-priority')?.props.value).toBe('low')
    screen.press(screen.byTestID('nav-board')!)
    const card = (id: number) => screen.find(n => n.props.testID === `board-card-${id}` && String(n.props.accessibilityLabel).startsWith(`APP-${id},`))
    await screen.waitFor(() => !!card(10), 'first card')
    expect(screen.byTestID('nav-board')?.props.accessibilityState).toEqual({ selected: true })
    expect(screen.byTestID('lane-scroll-1')?.type).toBe('ScrollView')
    expect(screen.byTestID('card-due-10')?.props.accessibilityLabel).toContain('Overdue')
    expect(screen.texts()).toContain('Release · Desktop')
    screen.press(screen.byTestID('detail-split')!, 'onResize', { sizes: [900, 0] })
    await screen.settle()
    screen.press(screen.byTestID('board-density')!)
    await screen.settle()
    expect(screen.texts()).not.toContain('Release · Desktop')
    expect(screen.byTestID('card-due-10')).toBeDefined()
    screen.press(screen.byTestID('board-density')!)
    await screen.settle()
    expect(screen.texts()).toContain('Release · Desktop')
    expect(screen.byTestID('board-sort')?.type).toBe('Picker')
    expect(screen.byTestID('filter-options')).toBeUndefined()
    screen.press(screen.byTestID('toggle-filters')!)
    await screen.settle()
    expect(screen.byTestID('board-priority')?.type).toBe('Picker')
    screen.press(screen.byTestID('board-priority')!, 'onValueChange', { value: 'urgent' })
    await screen.settle()
    expect(card(10)).toBeUndefined()
    expect(screen.byTestID('no-matches')).toBeDefined()
    screen.press(screen.byTestID('toggle-filters')!)
    await screen.settle()
    screen.press(screen.byTestID('quick-clear-filters')!)
    await screen.waitFor(() => !!card(10), 'clear priority')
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
    expect(title.style.minHeight).toBe(36)
    expect(title.style.maxHeight).toBe(82)
    expect(screen.byTestID('lane-scroll-1')?.props.scrollTarget).toMatchObject({ id: 'board-card-11' })
    expect(screen.texts()).toContain('2 of 2')
    expect(screen.byTestID('inspector-actions')?.type).toBe('Button')
    expect(screen.byTestID('inspector-copy-link')?.type).toBe('Button')
    expect(screen.byTestID('inspector-priority')?.type).toBe('Picker')
    expect(screen.byTestID('inspector-type')?.type).toBe('Picker')
    expect(screen.byTestID('inspector-save-btn')?.props.disabled).toBe(true)
    expect(screen.byTestID('inspector-tabs')?.type).toBe('SegmentedControl')
    expect(screen.byTestID('inspector-desc-input')?.props.multiline).toBe(true)
    screen.press(screen.byTestID('expand-description')!)
    await screen.settle()
    expect(screen.byTestID('expand-description')?.props.accessibilityState).toMatchObject({ expanded: true })
    expect(screen.byTestID('inspector-desc-input')?.props.value).toHaveLength(1000)
    screen.type(screen.byTestID('inspector-points-input')!, '-1')
    await screen.settle()
    expect(screen.texts()).toContain('Enter a non-negative estimate or leave points blank.')
    expect(screen.byTestID('inspector-save-btn')?.props.disabled).toBe(true)
    screen.type(screen.byTestID('inspector-points-input')!, '')
    await screen.settle()
    expect(screen.byTestID('inspector-validation')).toBeUndefined()
    screen.type(title, 'Temporary edit')
    await screen.settle()
    screen.press(screen.byTestID('inspector-revert')!)
    await screen.settle()
    expect(screen.byTestID('inspector-title-input')?.props.value).toBe('Example card 11')
    expect(screen.byTestID('inspector-save-btn')?.props.disabled).toBe(true)
    screen.type(screen.byTestID('inspector-title-input')!, 'New title')
    await screen.settle()
    expect(screen.byTestID('inspector-save-btn')?.props.disabled).toBe(false)
    const light = screen.byTestID('workspace-sheet')!.style.backgroundColor
    const lightCard = card(10)!.style.backgroundColor
    screen.appearance('dark')
    await screen.settle()
    expect(screen.byTestID('workspace-sheet')!.style.backgroundColor).not.toBe(light)
    expect(card(10)!.style.backgroundColor).not.toBe(lightCard)
    expect(screen.byTestID('inspector-title-input')?.props.value).toBe('New title')
    screen.appearance('light')
    await screen.settle()
    expect(screen.byTestID('workspace-sheet')!.style.backgroundColor).toBe(light)
    expect(screen.byTestID('detail-pane')?.props.collapsed).toBe(false)
    const save = screen.find(n => n.props.accessibilityLabel === 'Save Changes')!
    command('save-card')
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
    screen.press(screen.find(n => n.props.accessibilityLabel === 'Close issue inspector')!)
    await screen.settle()
    screen.press(screen.byTestID('nav-list')!)
    await screen.settle()
    const checkbox = () => screen.find(n => n.type === 'Checkbox' && n.props.accessibilityLabel === 'Select APP-10 for bulk action')
    expect(checkbox()).toBeUndefined()
    screen.press(screen.byTestID('board-select-mode')!)
    await screen.settle()
    screen.press(checkbox()!, 'onValueChange', { value: true })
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
  let latest = cards[0]!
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
      return { card: path.endsWith('/10') ? latest : cards[1], comments: [], checklists: [] }
    },
  })
  try {
    await screen.waitFor(() => screen.texts().includes('My board'), 'workspace')
    screen.press(screen.byTestID('nav-board')!)
    const card = (id: number) => screen.find(n => n.props.testID === `board-card-${id}` && String(n.props.accessibilityLabel).startsWith(`APP-${id},`))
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
    expect(screen.byTestID('card-draft-10')).toBeDefined()
    screen.press(screen.byTestID('inspector-prev')!)
    await screen.waitFor(() => screen.byTestID('inspector-title-input')?.props.value === 'Draft title', 'restored draft')
    screen.press(screen.byTestID('inspector-tabs')!, 'onValueChange', { value: 'comments' })
    await screen.settle()
    screen.type(screen.byTestID('inspector-comment-input')!, 'Still writing')
    screen.press(screen.byTestID('project-view')!, 'onValueChange', { value: 'list' })
    await screen.settle()
    expect(screen.byTestID('inspector-comment-input')?.props.value).toBe('Still writing')
    screen.press(screen.byTestID('inspector-next')!)
    await screen.waitFor(() => screen.byTestID('inspector-title-input')?.props.value === 'Example card 11', 'next card')
    expect(screen.byTestID('inspector-comment-input')?.props.multiline).toBe(true)
    latest = { ...latest, title: 'Changed elsewhere', revision: 3 }
    screen.press(screen.byTestID('inspector-prev')!)
    await screen.waitFor(() => screen.byTestID('inspector-title-input')?.props.value === 'Draft title', 'previous card')
    expect(screen.byTestID('inspector-conflict')).toBeDefined()
    expect(screen.byTestID('inspector-save-btn')?.props.disabled).toBe(true)
    screen.press(screen.byTestID('inspector-tabs')!, 'onValueChange', { value: 'comments' })
    await screen.settle()
    expect(screen.byTestID('inspector-comment-input')?.props.value).toBe('Still writing')
    screen.press(screen.byTestID('discard-draft')!)
    await screen.waitFor(() => screen.byTestID('inspector-title-input')?.props.value === 'Changed elsewhere', 'reloaded server title')
    expect(screen.byTestID('inspector-conflict')).toBeUndefined()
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
        return { board: linked, columns: [...columns, { id: 2, name: 'Done', board_id: 1, slug: 'done', position: 2 }], cards: [{ ...cards[0], comment_count: 1, checklist_total: 2 }, cards[1]], sprints: [{ id: 4, name: 'Next sprint', status: 'planned' }] }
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
    screen.press(screen.byTestID('nav-github')!)
    await screen.settle()
    screen.press(screen.byTestID('gh-filter')!, 'onValueChange', { value: 'paused' })
    await screen.settle()
    expect(screen.byTestID('empty-repositories')).toBeDefined()
    screen.press(screen.byTestID('reset-repositories')!)
    await screen.settle()
    expect(screen.byTestID('gh-filter')?.props.value).toBe('all')
    expect(screen.byTestID('empty-repositories')).toBeUndefined()
    screen.press(screen.byTestID('nav-board')!)
    await screen.settle()
    screen.press(screen.byTestID('toggle-filters')!)
    await screen.settle()
    screen.press(screen.byTestID('board-assignee')!, 'onValueChange', { value: '6' })
    await screen.settle()
    expect(screen.byTestID('board-card-10')).toBeUndefined()
    screen.press(screen.byTestID('filter-clear-all')!)
    await screen.settle()
    expect(screen.byTestID('board-card-10')).toBeDefined()
    screen.press(screen.byTestID('add-column-card-2')!)
    await screen.settle()
    expect(screen.byTestID('composer-column')?.props.value).toBe('2')
    screen.press(screen.byTestID('new-card-btn')!)
    await screen.settle()
    screen.press(screen.byTestID('card-comments-10')!)
    await screen.waitFor(() => !!screen.byTestID('inspector-comment-input'), 'comment shortcut')
    expect(screen.requests.filter(request => request === 'GET /api/cards/10')).toHaveLength(1)
    screen.press(screen.byTestID('inspector-tabs')!, 'onValueChange', { value: 'details' })
    await screen.settle()
    expect(screen.texts()).toContain('Skip GitHub for this edit')
    screen.press(screen.byTestID('inspector-tabs')!, 'onValueChange', { value: 'comments' })
    await screen.settle()
    expect(screen.texts()).toContain('Also post to GitHub')
    screen.press(screen.byTestID('inspector-tabs')!, 'onValueChange', { value: 'details' })
    await screen.settle()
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
    screen.press(screen.find(n => n.props.accessibilityLabel === 'Close issue inspector')!)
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
    expect(screen.texts()).toContain('3 open issues')
    expect(screen.find(n => n.props.accessibilityLabel === 'Open board My board, 3 open issues')).toBeDefined()
    expect(screen.mutationErrors).toHaveLength(0)
  }
  finally {
    screen.unmount()
  }
}, 30000)

it('opens an existing personal board from Team even when absent from the project sidebar', async () => {
  const bundle = await compileNativeBundle({ screens: { Main: 'resources/native/desktop/Main.stx' }, root: process.cwd() })
  const member = { user_id: 7, name: 'Sam Chen', status: 'active' }
  const personal = { ...board, id: 3, name: member.name }
  const team = { id: 1, name: 'Team', members: [member] }
  const screen = mountNativeScreen(bundle.code, 'Main', {
    platform: 'macos',
    apiBase: profile.url,
    storage: { 'projectshq.native.profiles.v1': JSON.stringify({ activeId: profile.id, profiles: [profile] }) },
    globals: { AbortController, URL },
    api(path) {
      if (path.includes('/api/workspace'))
        return { ...workspace, team }
      if (path.includes('/api/team/boards'))
        return { team, members: [{ ...member, board: personal, cards: [], open_count: 0 }] }
      if (path.includes('/api/boards/3'))
        return { board: personal, columns: [{ ...columns[0], board_id: 3 }], cards: [], sprints: [] }
      return { board, columns, cards, sprints: [] }
    },
  })
  try {
    await screen.waitFor(() => screen.texts().includes('My board'), 'workspace')
    screen.press(screen.byTestID('nav-team')!)
    await screen.settle()
    screen.press(screen.byTestID('member-board-btn-7')!)
    await screen.settle()
    expect(screen.requests.map(request => request.split('?')[0])).toContain('GET /api/boards/3')
    expect(screen.requests.some(request => request.startsWith('POST '))).toBe(false)
    expect(screen.byTestID('member-kanban-board')).toBeDefined()
    expect(screen.byTestID('member-quick-add-input')?.props.placeholder).toBe('Add issue to Sam Chen’s board…')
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
    expect(screen.byTestID('check-icon-35')?.props.symbol).toBe('circle')
    screen.press(screen.byTestID('check-35')!)
    await screen.settle()
    expect(screen.byTestID('check-icon-35')?.props.symbol).toBe('checkmark.circle.fill')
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
      const projectRow = (id: number) => screen.byTestID((platform === 'macos' ? 'nav-project-' : 'project-') + id)
      const hasProject = (id: number): boolean => !!projectRow(id)
      await screen.waitFor(() => hasProject(2), 'second project in the team')
      expect(screen.byTestID('board-switcher')).toBeUndefined()
      expect(hasProject(4)).toBe(false)
      expect(screen.requests.some(p => p.includes('/boards/4'))).toBe(false)
      screen.press(projectRow(2)!)
      await screen.waitFor(() => screen.requests.some(p => p.includes('/boards/2')), 'website')
      screen.press(screen.byTestID('team-switcher')!)
      await screen.waitFor(() => !!screen.byTestID('select-team-2'), 'team menu')
      screen.press(screen.byTestID('select-team-2')!)
      await screen.waitFor(() => hasProject(3), 'engineering projects')
      await screen.waitFor(() => screen.requests.some(p => p.includes('/boards/3')), 'mobile')
      expect(hasProject(2)).toBe(false)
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
    const choices: string[] = []
    const screen = mountNativeScreen(bundle.code, name, {
      platform: 'macos',
      globals: { AbortController, URL },
      craft: {
        desktop: {
          appearance: {
            get: async () => 'system',
            set: async (value: string) => {
              choices.push(value)
              return value
            },
          },
        },
      },
    })
    try {
      expect(screen.byTestID(id)?.props.source).toBe('bundle://AppIcon.icns')
      if (name === 'Settings') {
        await screen.waitFor(() => !!screen.byTestID('appearance-mode'), 'appearance preference')
        expect(screen.byTestID('appearance-mode')?.props.value).toBe('system')
        for (const value of ['dark', 'light', 'system']) {
          screen.press(screen.byTestID('appearance-mode')!, 'onValueChange', { value })
          await screen.settle()
          expect(screen.byTestID('appearance-mode')?.props.value).toBe(value)
        }
        expect(choices).toEqual(['dark', 'light', 'system'])
        expect(screen.byTestID('settings-auth-mode')?.type).toBe('SegmentedControl')
        screen.press(screen.byTestID('settings-auth-mode')!, 'onValueChange', { value: 'token', index: 2 })
        await screen.settle()
        expect(screen.byTestID('settings-token-input')?.props.type).toBe('password')
        expect(screen.byTestID('settings-password-input')).toBeUndefined()
        screen.type(screen.byTestID('settings-token-input')!, 'draft')
        screen.press(screen.byTestID('settings-auth-mode')!, 'onValueChange', { value: 'register', index: 1 })
        await screen.settle()
        expect(screen.byTestID('settings-name-input')).toBeDefined()
        expect(screen.byTestID('settings-signin-btn')?.props.title).toBe('Create Account')
        screen.press(screen.byTestID('settings-auth-mode')!, 'onValueChange', { value: 'token', index: 2 })
        await screen.settle()
        expect(screen.byTestID('settings-token-input')?.props.value).toBe('')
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
    expect(screen.byTestID('auth-server')?.type).toBe('Button')
    screen.press(screen.byTestID('auth-submit-btn')!)
    await screen.settle()
    expect(screen.byTestID('auth-error')?.props.accessibilityLabel).toBe('Enter your email address.')
    expect(screen.requests).toHaveLength(0)
    screen.press(screen.byTestID('auth-server')!)
    await screen.settle()
    expect(screen.byTestID('auth-url-input')?.props.type).toBe('url')
    screen.press(screen.byTestID('auth-server')!)
    await screen.settle()
    expect(screen.byTestID('auth-url-input')).toBeUndefined()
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

it('keeps the whole sprint backlog reachable and separates cards in scope', async () => {
  const bundle = await compileNativeBundle({ screens: { Main: 'resources/native/desktop/Main.stx' }, root: process.cwd() })
  const backlog = Array.from({ length: 61 }, (_, i) => ({
    ...cards[0]!, id: i + 100, position: i, card_key: `APP-${i + 100}`,
  }))
  const screen = mountNativeScreen(bundle.code, 'Main', {
    platform: 'macos',
    apiBase: profile.url,
    storage: { 'projectshq.native.profiles.v1': JSON.stringify({ activeId: profile.id, profiles: [profile] }) },
    globals: { AbortController, URL },
    api(path) {
      if (path.includes('/api/workspace'))
        return workspace
      return { board, columns, cards: [...backlog, { ...cards[0], sprint_id: 8 }], sprints: [{ id: 8, name: 'Beta', status: 'active' }] }
    },
  })
  try {
    await screen.waitFor(() => !!screen.byTestID('workspace-navigation'), 'workspace')
    screen.press(screen.byTestID('nav-sprints')!)
    await screen.waitFor(() => !!screen.byTestID('more-backlog'), 'backlog pagination')
    expect(screen.byTestID('sprint-card-10')).toBeDefined()
    expect(backlog.filter(card => screen.byTestID(`sprint-card-${card.id}`))).toHaveLength(24)
    while (screen.byTestID('more-backlog')) {
      const shown = backlog.filter(card => screen.byTestID(`sprint-card-${card.id}`)).length
      screen.press(screen.byTestID('more-backlog')!)
      await screen.settle()
      expect(backlog.filter(card => screen.byTestID(`sprint-card-${card.id}`)).length).toBeGreaterThan(shown)
    }
    expect(backlog.every(card => screen.byTestID(`sprint-card-${card.id}`))).toBe(true)
    expect(screen.byTestID('more-backlog')).toBeUndefined()
  }
  finally {
    screen.unmount()
  }
}, 30000)

it('opens the desktop command menu, switches cycles, and edits inspector due dates and labels', async () => {
  const bundle = await compileNativeBundle({ screens: { Main: 'resources/native/desktop/Main.stx' }, root: process.cwd() })
  const patches: Array<{ path: string, body: Record<string, unknown> }> = []
  let currentCard = { ...cards[0]!, labels: [{ name: 'Release', color: '#4a52d6' }] }
  const sprints = [
    { id: 8, name: 'Cycle 8', status: 'active', goal: 'Ship Linear UI' },
    { id: 9, name: 'Cycle 9', status: 'planning', goal: 'Polish sync' },
  ]
  const screen = mountNativeScreen(bundle.code, 'Main', {
    platform: 'macos',
    apiBase: profile.url,
    storage: { 'projectshq.native.profiles.v1': JSON.stringify({ activeId: profile.id, profiles: [profile] }) },
    globals: { AbortController, URL },
    api(path, init) {
      if (path.includes('/api/workspace'))
        return workspace
      if (path.includes('/api/boards/'))
        return { board, columns, cards: [currentCard], sprints }
      if (init.method === 'PATCH' && path.endsWith('/api/cards/10')) {
        const body = JSON.parse(String(init.body || '{}')) as Record<string, unknown>
        patches.push({ path, body })
        currentCard = {
          ...currentCard,
          ...(body.due_date !== undefined ? { due_date: body.due_date as string | null } : {}),
          ...(body.labels !== undefined ? { labels: body.labels as Array<{ name: string, color: string }> } : {}),
          revision: currentCard.revision + 1,
        }
        return { card: currentCard }
      }
      if (path.endsWith('/api/cards/10'))
        return { card: currentCard, checklists: [], comments: [] }
      return {}
    },
  })
  try {
    await screen.waitFor(() => !!screen.byTestID('sidebar-command-menu'), 'sidebar command menu trigger')
    screen.press(screen.byTestID('sidebar-command-menu')!)
    await screen.waitFor(() => !!screen.byTestID('desktop-command-menu'), 'command menu')
    screen.type(screen.byTestID('command-menu-input')!, 'cycles')
    await screen.settle()
    screen.press(screen.byTestID('command-menu-input')!, 'onSubmitEditing', {})
    await screen.waitFor(() => !!screen.byTestID('sprint-selector'), 'cycle switcher')
    expect(screen.byTestID('sprint-selector')?.props.value).toBe('8')
    screen.press(screen.byTestID('sprint-selector')!, 'onValueChange', { value: '9' })
    await screen.settle()
    expect(screen.byTestID('sprint-selector')?.props.value).toBe('9')
    expect(screen.texts().some(t => t.includes('Polish sync'))).toBe(true)

    screen.press(screen.byTestID('nav-board')!)
    await screen.waitFor(() => !!screen.byTestID('board-card-10'), 'board card')
    screen.press(screen.byTestID('board-card-10')!)
    await screen.waitFor(() => !!screen.byTestID('inspector-due-input'), 'inspector due date')
    screen.type(screen.byTestID('inspector-due-input')!, '2026-12-31')
    screen.press(screen.byTestID('inspector-due-input')!, 'onSubmitEditing', {})
    await screen.waitFor(() => patches.length === 1, 'due date patch')
    expect(patches[0]?.body.due_date).toBe('2026-12-31')
    screen.type(screen.byTestID('inspector-due-input')!, 'someday')
    screen.press(screen.byTestID('inspector-due-input')!, 'onSubmitEditing', {})
    await screen.settle()
    expect(screen.texts().some(t => t.includes('"someday" is not a date'))).toBe(true)
    expect(patches).toHaveLength(1)

    screen.type(screen.byTestID('inspector-label-input')!, 'Auth')
    screen.press(screen.byTestID('inspector-label-input')!, 'onSubmitEditing', {})
    await screen.waitFor(() => patches.length === 2, 'label patch')
    expect(patches[1]?.body.labels).toEqual([
      { name: 'Release', color: '#4a52d6' },
      expect.objectContaining({ name: 'Auth' }),
    ])
    expect(screen.mutationErrors).toHaveLength(0)
  }
  finally {
    screen.unmount()
  }
}, 30000)

it('says it is offline while the server is out of reach and clears that by itself afterwards', async () => {
  const bundle = await compileNativeBundle({ screens: { Main: 'resources/native/desktop/Main.stx' }, root: process.cwd() })
  let reachable = true
  const columnsWithDone = [...columns, { id: 9, board_id: 2, name: 'Shipped', slug: 'done', position: 9, state_category: 'completed' }]
  const shipped = { ...cards[0]!, id: 12, card_key: 'APP-12', title: 'Already shipped', column_id: 9 }
  const screen = mountNativeScreen(bundle.code, 'Main', {
    platform: 'macos',
    viewportWidth: 1280,
    apiBase: profile.url,
    storage: { 'projectshq.native.profiles.v1': JSON.stringify({ activeId: profile.id, profiles: [profile] }) },
    globals: { AbortController, URL },
    async api(path) {
      if (!reachable)
        throw new Error('The Internet connection appears to be offline.')
      if (path.includes('/api/workspace'))
        return workspace
      if (path.includes('/api/boards/'))
        return { board, columns: columnsWithDone, cards: [...cards, shipped], sprints: [] }
      return {}
    },
  })
  try {
    const status = () => String(screen.byTestID('workspace-status')?.props.text ?? screen.byTestID('workspace-status')?.children.join(''))
    await screen.waitFor(() => screen.texts().includes('My board'), 'active board')
    await screen.waitFor(() => status() === 'Updated just now', 'sync time')
    expect(screen.byTestID('offline-banner')).toBeUndefined()

    reachable = false
    screen.press(screen.byTestID('toolbar-refresh')!)
    await screen.waitFor(() => !!screen.byTestID('offline-banner'), 'offline notice')
    expect(status()).toBe('Offline · updated just now')
    expect(screen.byTestID('error-banner')).toBeUndefined()
    expect(screen.texts()).toContain('My board')

    reachable = true
    screen.press(screen.byTestID('offline-retry')!)
    await screen.waitFor(() => !screen.byTestID('offline-banner'), 'back online')
    expect(status()).toBe('Updated just now')

    // Finished work is not waiting in the backlog.
    screen.press(screen.byTestID('nav-sprints')!)
    await screen.settle()
    expect(screen.texts()).not.toContain('Already shipped')
    expect(screen.mutationErrors).toHaveLength(0)
  }
  finally {
    screen.unmount()
  }
}, 30000)

it('shows a few labels in project settings, finds the rest, and saves the new name', async () => {
  const bundle = await compileNativeBundle({ screens: { Main: 'resources/native/desktop/Main.stx' }, root: process.cwd() })
  const labels = Array.from({ length: 300 }, (_, i) => ({ id: i + 1, name: `area-${i + 1}`, color: '#3366ff' }))
  const saved: unknown[] = []
  let command: (id: string) => void = () => {}
  const screen = mountNativeScreen(bundle.code, 'Main', {
    platform: 'macos',
    viewportWidth: 1260,
    apiBase: profile.url,
    storage: { 'projectshq.native.profiles.v1': JSON.stringify({ activeId: profile.id, profiles: [profile] }) },
    globals: { AbortController, URL, console: { ...console, warn() {} } },
    craft: { desktop: { onCommand(handler: typeof command) { command = handler }, onMessage() {} } },
    async api(path, init) {
      if (path.includes('/labels'))
        return { labels }
      if (path.includes('/api/workspace'))
        return workspace
      if (init.method === 'PATCH')
        saved.push(typeof init.body === 'string' ? JSON.parse(init.body) : init.body)
      return path.includes('/api/boards/') ? { board, columns, cards, sprints: [] } : {}
    },
  })
  try {
    await screen.waitFor(() => screen.texts().includes('My board'), 'active board')
    command('project-settings')
    await screen.waitFor(() => screen.texts().includes('Workspace Labels (300)'), 'project settings')
    const shown = () => screen.texts().filter(text => text.startsWith('area-')).length
    expect(shown()).toBe(24)
    screen.press(screen.byTestID('more-labels')!)
    await screen.settle()
    expect(shown()).toBe(72)
    screen.type(screen.byTestID('label-filter')!, 'area-29')
    await screen.waitFor(() => shown() === 11, 'matching labels')
    screen.type(screen.byTestID('project-name')!, 'my-board')
    await screen.settle()
    screen.press(screen.byTestID('save-project')!)
    await screen.waitFor(() => saved.length > 0, 'saved name')
    expect(saved[0]).toMatchObject({ name: 'my-board' })
    // The server's answer in this test keeps the old name, so the new one can only come from the save itself.
    await screen.waitFor(() => screen.texts().includes('my-board'), 'new name in the sidebar')
  }
  finally {
    screen.unmount()
  }
}, 20_000)

it('draws a long list and column as they are scrolled, and counts every issue in a group', async () => {
  const bundle = await compileNativeBundle({ screens: { Main: 'resources/native/desktop/Main.stx' }, root: process.cwd() })
  const many = Array.from({ length: 120 }, (_, i) => ({ ...cards[0], id: i + 1, position: i, card_key: `LONG-KEY#${i + 1}`, github_issue_number: i + 1 }))
  const screen = mountNativeScreen(bundle.code, 'Main', {
    platform: 'macos',
    viewportWidth: 1260,
    apiBase: profile.url,
    storage: { 'projectshq.native.profiles.v1': JSON.stringify({ activeId: profile.id, profiles: [profile] }) },
    globals: { AbortController, URL, console: { ...console, warn() {} } },
    craft: { desktop: { onCommand() {}, onMessage() {} } },
    async api(path) {
      if (path.includes('/api/workspace'))
        return workspace
      return path.includes('/api/boards/') ? { board, columns, cards: many, sprints: [] } : {}
    },
  })
  try {
    await screen.waitFor(() => screen.texts().includes('My board'), 'active board')
    const rows = () => screen.texts().filter(text => text.startsWith('LONG-KEY#')).length
    screen.press(screen.byTestID('nav-list')!)
    // The click draws a screenful; the rest follows in steps.
    while (!rows())
      await new Promise(resolve => setImmediate(resolve))
    expect(rows()).toBeLessThan(36)
    await screen.waitFor(() => rows() === 36, 'the rest of the first rows')
    const scroll = (y: number, height: number) => screen.press(screen.byTestID('workspace-scroll')!, 'onScroll', { nativeEvent: { contentOffset: { x: 0, y }, contentSize: { width: 900, height }, layoutMeasurement: { width: 900, height: 700 } } })
    scroll(0, 1500)
    await screen.settle()
    expect(rows()).toBe(36)
    scroll(500, 1500)
    scroll(520, 1500)
    await screen.waitFor(() => rows() === 72, 'more rows near the end')
    expect(screen.texts()).toContain('120')
    expect(screen.texts()).not.toContain('#1')
    // The click draws what the window can show (or reuses the pre-mounted first page immediately), and scrolling loads more.
    screen.press(screen.byTestID('nav-board')!)
    const laneCards = () => many.filter(card => screen.byTestID('board-card-' + card.id)).length
    while (!laneCards())
      await new Promise(resolve => setImmediate(resolve))
    expect(laneCards()).toBeLessThanOrEqual(16)
    await screen.waitFor(() => laneCards() === 16, 'first cards')
    screen.press(screen.byTestID('lane-scroll-1')!, 'onScroll', { nativeEvent: { contentOffset: { x: 0, y: 900 }, contentSize: { width: 230, height: 1600 }, layoutMeasurement: { width: 230, height: 600 } } })
    await screen.waitFor(() => laneCards() === 32, 'more cards near the end')
  }
  finally {
    screen.unmount()
  }
}, 30000)

it('fills one list group before the next, and reaches the next when a group is closed', async () => {
  const bundle = await compileNativeBundle({ screens: { Main: 'resources/native/desktop/Main.stx' }, root: process.cwd() })
  const lanes = [columns[0]!, { ...columns[0]!, id: 2, name: 'Doing', slug: 'doing', position: 2 }]
  // Every other issue sits in the second column, as on a synced board.
  const many = Array.from({ length: 120 }, (_, i) => ({ ...cards[0], id: i + 1, position: i, column_id: lanes[i % 2]!.id, card_key: `K-${i + 1}` }))
  const screen = mountNativeScreen(bundle.code, 'Main', {
    platform: 'macos',
    viewportWidth: 1260,
    apiBase: profile.url,
    storage: { 'projectshq.native.profiles.v1': JSON.stringify({ activeId: profile.id, profiles: [profile] }) },
    globals: { AbortController, URL, console: { ...console, warn() {} } },
    craft: { desktop: { onCommand() {}, onMessage() {} } },
    async api(path) {
      if (path.includes('/api/workspace'))
        return workspace
      return path.includes('/api/boards/') ? { board, columns: lanes, cards: many, sprints: [] } : {}
    },
  })
  try {
    await screen.waitFor(() => screen.texts().includes('My board'), 'active board')
    screen.press(screen.byTestID('nav-list')!)
    const shown = (column: number) => many.filter(card => card.column_id === lanes[column]!.id && screen.byTestID('list-card-' + card.id)).length
    await screen.waitFor(() => shown(0) === 36, 'the first group')
    expect(shown(1)).toBe(0)
    screen.press(screen.byTestID('list-group-col-' + columns[0]!.id)!)
    await screen.waitFor(() => shown(1) === 36, 'the second group')
    expect(shown(0)).toBe(0)
    expect(screen.byTestID('list-group-col-' + columns[0]!.id)).toBeTruthy()
  }
  finally {
    screen.unmount()
  }
}, 30000)

// A loop inside a list row makes stx build every row the slow way, which made a full board several times slower to open.
it('desktop board cards hold no nested loop', async () => {
  const source = await Bun.file('resources/native/desktop/Main.stx').text()
  const start = source.indexOf(':for="card in laneCards(lane)"')
  const card = source.slice(start, source.indexOf('remainingCardsInColumn(col.id) > 0', start))
  expect(start).toBeGreaterThan(0)
  expect(card).toContain('chipLabel(card, 2)')
  expect(card.slice(10)).not.toContain(':for=')
})
