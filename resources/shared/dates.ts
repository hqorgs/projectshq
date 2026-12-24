const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']

/** The local calendar day as `YYYY-MM-DD`. */
export function isoDay(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function realDay(year: number, month: number, day: number): string | null {
  const date = new Date(year, month, day)
  return date.getFullYear() === year && date.getMonth() === month && date.getDate() === day ? isoDay(date) : null
}

/** The place of the one name that starts with `word`, which needs at least three letters. */
function named(names: readonly string[], word: string): number {
  return word.length < 3 ? -1 : names.findIndex(name => name.startsWith(word))
}

/**
 * The day a person typed, as `YYYY-MM-DD`, or null when it is not one. Takes
 * `today`, `tomorrow`, `fri`, `next week`, `+3d`, `2w`, `Dec 28`, `28 Dec 2027`
 * and `2026-12-28`. A weekday is the next one after today, and a date without a
 * year is the next time it comes around.
 */
export function parseDay(text: string, today = new Date()): string | null {
  const value = text.trim().toLowerCase().replace(/,/g, ' ').replace(/\s+/g, ' ')
  const [year, month, day] = [today.getFullYear(), today.getMonth(), today.getDate()]
  const inDays = (days: number) => isoDay(new Date(year, month, day + days))

  if (value === 'today')
    return inDays(0)
  if (value === 'tomorrow' || value === 'tmr')
    return inDays(1)
  if (value === 'next week')
    return inDays(7)

  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(value)
  if (iso)
    return realDay(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]))

  const ahead = /^(?:\+|in )?(\d{1,3}) ?(d|days?|w|weeks?)$/.exec(value)
  if (ahead)
    return inDays(Number(ahead[1]) * (ahead[2]!.startsWith('w') ? 7 : 1))

  const weekday = named(WEEKDAYS, value.replace(/^next /, ''))
  if (weekday >= 0)
    return inDays((weekday - today.getDay() + 7) % 7 || 7)

  const date = /^([a-z]+) (\d{1,2})(?: (\d{4}))?$/.exec(value) ?? /^(\d{1,2}) ([a-z]+)(?: (\d{4}))?$/.exec(value)
  if (!date)
    return null
  const [first, second] = [date[1]!, date[2]!]
  const at = named(MONTHS, /\d/.test(first) ? second : first)
  const dayOfMonth = Number(/\d/.test(first) ? first : second)
  if (at < 0)
    return null
  if (date[3])
    return realDay(Number(date[3]), at, dayOfMonth)
  const passed = at < month || (at === month && dayOfMonth < day)
  return realDay(passed ? year + 1 : year, at, dayOfMonth)
}
