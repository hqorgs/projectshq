import { describe, expect, it } from 'bun:test'
import { csvCell, parseCsvRows } from '../../app/Support/csv'
import { importedCard, importPriority } from '../../app/Support/import'

describe('reading an import', () => {
  it('understands the priority names other trackers use', () => {
    expect(['Blocker', 'Critical', 'Highest', 'P0', 'Urgent'].map(importPriority)).toEqual(Array.from({ length: 5 }, () => 'urgent' as const))
    expect(['High', 'Major', 'P1'].map(importPriority)).toEqual(['high', 'high', 'high'])
    expect(['Low', 'Minor', 'Lowest', 'P3'].map(importPriority)).toEqual(['low', 'low', 'low', 'low'])
    expect(['', 'No priority', 'Medium', undefined].map(importPriority)).toEqual(['medium', 'medium', 'medium', 'medium'])
  })

  it('keeps type, points and labels from our own JSON export', () => {
    const card = importedCard({ title: 'Fix', type: 'Bug', points: 2.6, labels: ['api', 'web'], due_date: '2026-08-01T00:00:00Z' })
    expect(card).toMatchObject({ title: 'Fix', cardType: 'bug', storyPoints: 3, dueDate: '2026-08-01' })
    expect(card.labels.map(label => label.name)).toEqual(['api', 'web'])
  })

  it('stores no due date and no points for blank cells', () => {
    expect(importedCard({ title: 'Fix', 'due date': '', points: '' })).toMatchObject({ dueDate: null, storyPoints: null })
  })

  it('takes back the apostrophe the export adds to a formula', () => {
    const [cell] = parseCsvRows(csvCell('=1+1'))[0]!
    expect(importedCard({ title: cell }).title).toBe('=1+1')
    expect(importedCard({ title: '\'quoted\' word' }).title).toBe('\'quoted\' word')
  })

  it('reads a quote inside a plain field as text and ignores a byte order mark', () => {
    expect(parseCsvRows('Title,Status\n5" pipe,To Do\nNext,Done')).toEqual([['Title', 'Status'], ['5" pipe', 'To Do'], ['Next', 'Done']])
    expect(parseCsvRows('\uFEFF"Title","Status"\n"a ""b""",Done')).toEqual([['Title', 'Status'], ['a "b"', 'Done']])
  })
})
