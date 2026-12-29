import { describe, expect, test } from 'bun:test'
import {
  apiJson,
  cardBranchName,
  columnStatusKind,
  dueDateBadge,
  formatHours,
  formatShortDate,
  priorityIconSvg,
  statusIconSvg,
  userInitials,
} from '../../resources/functions/projectshq-api'
import {
  buildBoardSwimlanes, buildBurndownSvg, buildListGroups, bulkUpdate, cardChanges, captureDestination,
  dashboardLogin, indexBoard, insertionIndex, laneWindow, latestRequest, matchesSmartSearch, renderMarkdownSafe,
  roadmapAxis, sortDashboardCards, sprintTotals, toggleMarkdownTask,
} from '../../resources/functions/projectshq-dashboard'

describe('web dashboard', () => {
  test('opening a new card or closing a drawer cancels late reads', async () => {
    const drawer = latestRequest()
    const first = drawer.start()
    const late = Promise.resolve().then(() => drawer.current(first))
    const second = drawer.start()
    expect(first.aborted).toBeTrue()
    expect(await late).toBeFalse()
    expect(drawer.current(second)).toBeTrue()
    drawer.cancel()
    expect(drawer.current(second)).toBeFalse()
  })

  test('a capture opts in to exactly one connected destination', () => {
    expect(captureDestination('org/a', true, '')).toEqual({ post_to_github: false })
    expect(captureDestination('org/a', true, 'org/b')).toEqual({ post_to_github: false })
    expect(captureDestination('org/a', false, 'org/a')).toEqual({ post_to_github: false })
    expect(captureDestination('org/a', true, 'org/a')).toEqual({ post_to_github: true, github_repo: 'org/a' })
  })

  test('only changed fields travel with the original revision', () => {
    const original = { revision: 4, title: 'old', labels: [{ name: 'bug', color: '#abc' }], description: null }
    expect(cardChanges(original, { title: 'new', labels: [...original.labels], description: null })).toEqual({ title: 'new', revision: 4 })
  })

  test('bulk edits deduplicate, respect the limit and retain skipped or failed ids', async () => {
    const calls: number[][] = []
    const ids = Array.from({ length: 101 }, (_, i) => i + 1)
    const result = await bulkUpdate([...ids, 52], async (batch) => {
      calls.push(batch)
      if (batch[0] === 101)
        throw new Error('offline')
      return { ok: false, updated: 99, changedIds: batch.slice(1), skippedIds: [1], errors: ['Skipped 1'] }
    })
    expect(calls.map(chunk => chunk.length)).toEqual([100, 1])
    expect(result.remaining).toEqual([1, 101])
    expect(result.updated).toBe(99)
    expect(result.errors).toEqual(['Skipped 1', 'offline'])
  })

  test('an insertion target accounts for the removed card in the same lane', () => {
    const lane = [{ id: 10 }, { id: 20 }, { id: 30 }]
    expect(insertionIndex(lane, 10, 30)).toBe(1)
    expect(insertionIndex(lane, 10)).toBe(2)
    expect(insertionIndex(lane, 30, 10)).toBe(0)
    expect(insertionIndex(lane, 50, 20)).toBe(1)
  })

  test('a long lane draws its first cards and never hides the focused one', () => {
    const lane = Array.from({ length: 100 }, (_, i) => ({ id: i + 1 }))
    const ids = (limit: number, focused: number | null = null) => laneWindow(lane, limit, focused).map(card => card.id)
    expect(laneWindow(lane, 100)).toBe(lane)
    expect(ids(3)).toEqual([1, 2, 3])
    expect(ids(3, 2)).toEqual([1, 2, 3])
    expect(ids(3, 90)).toEqual([1, 2, 3, 90])
    expect(ids(3, 500)).toEqual([1, 2, 3])
  })

  test('full column occupancy survives filtering and progress prefers points', () => {
    const closed = new Set([1])
    const cards = Array.from({ length: 6 }, (_, i) => ({ column_id: 1, sprint_id: i || 0, story_points: 1 }))
    const open = { column_id: 2, sprint_id: 0, story_points: 9 }
    const board = indexBoard([...cards, open], closed)
    expect(board.columns.get(1)?.length).toBe(6)
    expect(indexBoard(cards.slice(0, 1), closed).columns.get(1)?.length).toBe(1)
    expect(sprintTotals({ status: 'active' }, board.totals.get(0)).pct).toBe(10)
    expect(sprintTotals({ status: 'completed', committed_points: 0, delivered_points: 0, committed_cards: 2, delivered_cards: 1 }, board.totals.get(0)).pct).toBe(50)
  })

  test('calendar day comes from the local clock even when UTC is tomorrow', () => {
    const local = new Date('2026-03-07T23:40:00-08:00')
    local.getFullYear = () => 2026
    local.getMonth = () => 2
    local.getDate = () => 7
    expect(dueDateBadge('2026-03-07', local)?.label).toBe('Due today')
    expect(dueDateBadge('2026-03-08', local)?.label).toBe('In 1d')
    expect(dueDateBadge('2026-04-02', local)?.label).toBe('Apr 2')
    expect([null, 5.4, 60].map(formatHours)).toEqual(['None yet', '5h', '2.5d'])
  })

  test('the login redirect stays on the dashboard and carries only the request code', () => {
    const href = new URL(dashboardLogin('abc_123'), 'https://example.test')
    expect(href.searchParams.get('redirect')).toBe('/dashboard?connect=abc_123')
    expect(dashboardLogin('')).toBe('/login')
  })

  test('JSON endpoints reject malformed successes and unexpected empty bodies', async () => {
    await expect(apiJson('data:text/plain,Oops')).rejects.toThrow('Invalid JSON')
    await expect(apiJson('data:application/json,')).rejects.toThrow('Invalid JSON')
    await expect(apiJson('data:application/json,null')).rejects.toThrow('Invalid JSON')
  })

  test('Linear status, priority, avatar, branch, and Markdown helpers are safe and consistent', () => {
    expect(columnStatusKind({ name: 'In Progress', slug: 'in-progress', github_state_mapping: 'open' })).toBe('in_progress')
    expect(columnStatusKind({ name: 'Done', slug: 'done', github_state_mapping: 'closed' })).toBe('done')
    expect(columnStatusKind({ name: 'Backlog', slug: 'backlog', github_state_mapping: 'open' })).toBe('backlog')
    expect(statusIconSvg({ name: 'Done', slug: 'done', github_state_mapping: 'closed' })).toContain('#4a52d6')
    expect(priorityIconSvg('urgent')).toContain('#e5484d')
    expect(userInitials('Chris Breuer')).toBe('CB')
    expect(formatShortDate('2026-12-20')).toBe('Dec 20')
    expect(cardBranchName({ card_key: 'PHQ-42', title: 'Fix Two-Way Sync!' })).toBe('phq-42-fix-two-way-sync')
    const rendered = renderMarkdownSafe('# Title\n\n<script>alert(1)</script> **bold** `code` [docs](https://projectshq.org)')
    expect(rendered).toContain('<h1>Title</h1>')
    expect(rendered).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(rendered).toContain('<strong>bold</strong>')
    expect(rendered).toContain('<code>code</code>')
    expect(rendered).toContain('href="https://projectshq.org"')
    const axis = roadmapAxis(
      [{ id: 1, name: 'Cycle 1', start_date: '2026-12-01', end_date: '2026-12-31' }],
      [],
      new Date('2026-12-16T12:00:00Z'),
    )
    expect(axis.gridTicks.length).toBeGreaterThan(2)
    expect(axis.todayPct).toBeGreaterThan(40)
    expect(axis.todayPct).toBeLessThan(60)
  })

  test('smart search operators, dynamic grouping, swimlanes, sorting, GFM markdown, and burndown SVG work cleanly', () => {
    const sampleCards = [
      {
        id: 1,
        board_id: 1,
        column_id: 10,
        card_key: 'PHQ-1',
        title: 'Fix login redirect',
        priority: 'urgent',
        card_type: 'bug',
        position: 1,
        story_points: 5,
        due_date: '2026-01-01',
        assignee_user_id: 7,
        assignee_name: 'Chris',
        sprint_id: 100,
        github_issue_number: 42,
        github_repo: 'hqorgs/projectshq',
        labels: [{ name: 'Auth', color: '#4a52d6' }],
        updated_at: '2026-12-19T12:00:00Z',
        created_at: '2026-12-01T12:00:00Z',
      },
      {
        id: 2,
        board_id: 1,
        column_id: 20,
        card_key: 'PHQ-2',
        title: 'Write docs',
        priority: 'low',
        card_type: 'task',
        position: 0,
        story_points: 1,
        due_date: null,
        assignee_user_id: null,
        assignee_name: null,
        sprint_id: null,
        github_issue_number: null,
        github_repo: null,
        labels: [],
        updated_at: '2026-12-10T12:00:00Z',
        created_at: '2026-12-02T12:00:00Z',
      },
    ] as any[]
    const cols = [
      { id: 10, board_id: 1, name: 'In Progress', slug: 'in-progress', color: '#f59e0b', position: 0, wip_limit: null, github_state_mapping: 'open', github_label_mapping: null },
      { id: 20, board_id: 1, name: 'Done', slug: 'done', color: '#10b981', position: 1, wip_limit: null, github_state_mapping: 'closed', github_label_mapping: null },
    ] as any[]
    const sprints = [{ id: 100, board_id: 1, name: 'Cycle 1', goal: null, status: 'active', start_date: '2026-12-01', end_date: '2026-12-14' }] as any[]

    expect(matchesSmartSearch(sampleCards[0], 'is:urgent has:github is:overdue assignee:me label:auth', 7, '2026-12-20')).toBe(true)
    expect(matchesSmartSearch(sampleCards[1], 'is:urgent', 7, '2026-12-20')).toBe(false)
    expect(matchesSmartSearch(sampleCards[1], 'assignee:none docs', 7, '2026-12-20')).toBe(true)

    expect(sortDashboardCards(sampleCards, 'priority', 'asc').map(c => c.card_key)).toEqual(['PHQ-1', 'PHQ-2'])
    expect(sortDashboardCards(sampleCards, 'estimate', 'asc').map(c => c.card_key)).toEqual(['PHQ-1', 'PHQ-2'])
    expect(sortDashboardCards(sampleCards, 'title', 'desc').map(c => c.card_key)).toEqual(['PHQ-2', 'PHQ-1'])

    const prioGroups = buildListGroups(sampleCards, cols, sprints, 'priority', false)
    expect(prioGroups.map(g => g.id)).toEqual(['prio-urgent', 'prio-low'])
    const sprintGroups = buildListGroups(sampleCards, cols, sprints, 'sprint', false)
    expect(sprintGroups.map(g => g.id)).toEqual(['sprint-100', 'sprint-backlog'])
    const assigneeLanes = buildBoardSwimlanes(sampleCards, 'assignee')
    expect(assigneeLanes.map(l => l.label)).toEqual(['Chris', 'Unassigned'])

    const gfm = renderMarkdownSafe('- [ ] Ship PHQ-14\n- [x] Done ~~old~~\n\n---\n\n```ts\nconst x = 1\n```\n\n| A | B |\n| - | - |\n| 1 | 2 |')
    expect(gfm).toContain('data-md-task="0"')
    expect(gfm).toContain('data-issue-ref="PHQ-14"')
    expect(gfm).toContain('<del>old</del>')
    expect(gfm).toContain('<hr />')
    expect(gfm).toContain('data-copy-code="1"')
    expect(gfm).toContain('<table>')
    expect(toggleMarkdownTask('- [ ] First\n- [x] Second', 0)).toBe('- [x] First\n- [x] Second')

    const svg = buildBurndownSvg([
      { date: '2026-12-01', ideal: 0, scope: 10, completed: 2 },
      { date: '2026-12-14', ideal: 10, scope: 10, completed: 8 },
    ], 10)
    expect(svg).not.toBeNull()
    expect(svg?.startLabel).toBe('Dec 1')
    expect(svg?.endLabel).toBe('Dec 14')
    expect(svg?.completedPath).toContain(',')

    const quarterAxis = roadmapAxis(sprints, [], new Date('2026-12-07T12:00:00Z'), 'quarter')
    expect(quarterAxis.gridTicks.length).toBeGreaterThan(3)
  })

  test('keeps URLs and non-issue technical tokens safe in Markdown autolinking and parses HTTPS issue deep links', async () => {
    const md = renderMarkdownSafe('See https://example.com/browse/APP-123 and [spec](https://example.com/APP-9) plus UTF-8, SHA-256, ISO-8601, RFC-9110, and real ENG-42.')
    expect(md).toContain('href="https://example.com/browse/APP-123"')
    expect(md).toContain('href="https://example.com/APP-9"')
    expect(md).not.toContain('data-issue-ref="APP-123"')
    expect(md).not.toContain('data-issue-ref="APP-9"')
    expect(md).not.toContain('data-issue-ref="UTF-8"')
    expect(md).not.toContain('data-issue-ref="SHA-256"')
    expect(md).not.toContain('data-issue-ref="ISO-8601"')
    expect(md).not.toContain('data-issue-ref="RFC-9110"')
    expect(md).toContain('data-issue-ref="ENG-42"')

    const { parseDeepLink } = await import('../../resources/native/projectshq-client')
    expect(parseDeepLink('https://projectshq.org/dashboard?issue=APP-42')).toEqual({ kind: 'card', cardKey: 'APP-42' })
    expect(parseDeepLink('https://projectshq.org/boards/7')).toEqual({ kind: 'board', boardId: 7 })
    expect(parseDeepLink('https://projectshq.org/issues/ENG-99')).toEqual({ kind: 'card', cardKey: 'ENG-99' })
    expect(parseDeepLink('https://projectshq.org/inbox')).toEqual({ kind: 'section', section: 'inbox' })
    expect(parseDeepLink('projectshq://inbox')).toEqual({ kind: 'section', section: 'inbox' })
    expect(parseDeepLink('projectshq://my-issues')).toEqual({ kind: 'section', section: 'my-issues' })
    expect(parseDeepLink('projectshq://roadmap')).toEqual({ kind: 'section', section: 'roadmap' })
  })

  test('renders @mention pills, safe HTTPS images, markdown selection wrapping, and triage state_category icons', async () => {
    const { wrapMarkdownSelection } = await import('../../resources/functions/projectshq-dashboard')
    const { columnStatusKind, statusIconSvg } = await import('../../resources/functions/projectshq-api')

    const md = renderMarkdownSafe('Ping @chris on ![diagram](https://example.com/a.png) and skip `code @notmention`.')
    expect(md).toContain('class="phq-md-mention">@chris</span>')
    expect(md).toContain('<img src="https://example.com/a.png" alt="diagram" loading="lazy" />')
    expect(md).toContain('<code>code @notmention</code>')

    const wrapped = wrapMarkdownSelection('hello world', 6, 11, '**', '**')
    expect(wrapped.value).toBe('hello **world**')
    expect(wrapped.start).toBe(8)
    expect(wrapped.end).toBe(13)

    expect(columnStatusKind({ name: 'Incoming', slug: 'incoming', github_state_mapping: 'open', state_category: 'triage' })).toBe('triage')
    expect(statusIconSvg({ name: 'Incoming', slug: 'incoming', github_state_mapping: 'open', state_category: 'triage' })).toContain('#f97316')
    expect(columnStatusKind({ name: 'Shipped', slug: 'shipped', github_state_mapping: 'open', state_category: 'completed' })).toBe('done')
  })

  test('loads both light and dark ProductShot hero images eagerly and installs Pantry unconditionally in release iOS job', async () => {
    const productShot = await Bun.file('resources/components/ProductShot.stx').text()
    expect(productShot).toContain('class="site-shot-light"')
    expect(productShot).toContain('class="site-shot-dark"')
    expect(productShot).not.toContain('loading="lazy"')
    expect((productShot.match(/loading="\{\{ loading \}\}"/g) ?? []).length).toBe(2)

    const { YAML } = await import('bun')
    const workflow = YAML.parse(await Bun.file('.github/workflows/release.yml').text()) as {
      jobs: { ios: { steps: Array<Record<string, any>> } }
    }
    const pantryStep = workflow.jobs.ios.steps.find(step => step.id === 'pantry_ios')
    expect(pantryStep).toBeDefined()
    expect(pantryStep?.if).toBeUndefined()
    expect(pantryStep?.with?.['apple-signing']).toBe('${{ steps.flags.outputs.has_ios_signing }}')
  })
})
