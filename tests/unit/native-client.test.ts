import { describe, expect, it } from 'bun:test'
import {
  buildBoardDigestMarkdown,
  buildCardAiPrompt,
  computeBoardHealthScore,
  computeSprintProgress,
  filterCards,
  formatCount,
  maskToken,
  normalizeBaseUrl,
  readEventText,
  sortCards,
} from '../../resources/native/projectshq-client'
import type { ProjectsCard, ProjectsColumn, ProjectsSprint } from '../../resources/native/projectshq-client'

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
})
