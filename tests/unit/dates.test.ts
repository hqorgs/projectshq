import { expect, it } from 'bun:test'
import { isoDay, parseDay } from '../../resources/shared/dates'

// A Thursday.
const today = new Date(2026, 11, 24, 15, 30)

it('reads the days people type', () => {
  const days: Record<string, string> = {
    'today': '2026-12-24',
    ' Tomorrow ': '2026-12-25',
    'next week': '2026-12-31',
    'fri': '2026-12-25',
    'Thursday': '2026-12-31',
    'next mon': '2026-12-28',
    '+3d': '2026-12-27',
    '2w': '2027-01-07',
    'in 10 days': '2027-01-03',
    'Dec 28': '2026-12-28',
    '28 december': '2026-12-28',
    'Jan 5': '2027-01-05',
    'Mar 1, 2028': '2028-03-01',
    '2026-12-28': '2026-12-28',
    '2027-1-5': '2027-01-05',
  }
  for (const [typed, day] of Object.entries(days))
    expect([typed, parseDay(typed, today)]).toEqual([typed, day])
})

it('rejects what is not a day', () => {
  for (const typed of ['', 'soon', 'th', 'Feb 30', '2026-02-30', '2026-13-01', 'smarch 4', '12', '12/28'])
    expect([typed, parseDay(typed, today)]).toEqual([typed, null])
})

it('formats the local day', () => {
  expect(isoDay(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05')
})
