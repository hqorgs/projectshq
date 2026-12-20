import { describe, expect, test } from 'bun:test'
import {
  apiJson,
  cardBranchName,
  columnStatusKind,
  dueDateBadge,
  formatShortDate,
  priorityIconSvg,
  statusIconSvg,
  userInitials,
} from '../../resources/functions/projectshq-api'
import {
  bulkUpdate, cardChanges, captureDestination, dashboardLogin, indexBoard, insertionIndex,
  latestRequest, renderMarkdownSafe, roadmapAxis, sprintTotals,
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
    expect(statusIconSvg({ name: 'Done', slug: 'done', github_state_mapping: 'closed' })).toContain('#5e6ad2')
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
})
