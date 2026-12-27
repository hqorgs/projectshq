import { cardTypes } from '../../resources/shared/contracts'
import { validDate } from './cards'
import { sanitizeLabelList } from './input'

export const MAX_IMPORTED_CARDS = 250

export interface ImportedCard {
  title: string
  description: string
  status: string
  priority: 'urgent' | 'high' | 'medium' | 'low'
  cardType: string
  dueDate: string | null
  storyPoints: number | null
  labels: Array<{ name: string, color: string }>
}

/** Undo the apostrophe `csvCell` puts before text a spreadsheet would run as a formula. */
function text(value: unknown): string {
  const raw = typeof value === 'string' || typeof value === 'number' ? String(value) : ''
  return raw.replace(/^'(?=\s*[=+\-@])/, '')
}

/** Jira says Blocker and Highest, GitHub says P0, Linear says No priority. */
export function importPriority(value: unknown): ImportedCard['priority'] {
  const name = text(value).trim().toLowerCase()
  if (/urgent|critical|blocker|highest|^p0$/.test(name))
    return 'urgent'
  if (/high|major|important|^p1$/.test(name))
    return 'high'
  if (/low|minor|trivial|^p[34]$/.test(name))
    return 'low'
  return 'medium'
}

/** One issue from a CSV row or a JSON file, under the names Jira, Linear, GitHub and our own export use. */
export function importedCard(source: Record<string, unknown>): ImportedCard {
  const pick = (...names: string[]) => names.map(name => source[name]).find(value => value != null && value !== '')
  const type = text(pick('card_type', 'type', 'issue type')).trim().toLowerCase()
  const due = text(pick('due_date', 'due date', 'due')).trim().slice(0, 10)
  const points = pick('story_points', 'points', 'estimate', 'story points')
  const labels = pick('labels', 'label')
  return {
    title: text(pick('title', 'summary', 'name')).trim().slice(0, 255),
    description: text(pick('description', 'body')),
    status: text(pick('status', 'state', 'column')).trim(),
    priority: importPriority(pick('priority')),
    cardType: (cardTypes as readonly string[]).includes(type) ? type : type === 'story' ? 'feature' : 'task',
    dueDate: due && validDate(due) ? due : null,
    storyPoints: points !== undefined && Number.isFinite(Number(points)) ? Math.max(0, Math.round(Number(points))) : null,
    labels: sanitizeLabelList(typeof labels === 'string' ? labels.split(/[;,]/) : labels),
  }
}
