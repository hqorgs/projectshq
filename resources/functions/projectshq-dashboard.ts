import { sprintPercentage } from '../shared/board'
import type { BulkResult, SprintHistory } from '../shared/contracts'
import type { PhqCard } from './projectshq-api'

export function latestRequest() {
  let controller: AbortController | undefined
  function cancel() {
    controller?.abort()
    controller = undefined
  }
  return {
    start() {
      cancel()
      controller = new AbortController()
      return controller.signal
    },
    current: (signal: AbortSignal) => controller?.signal === signal,
    cancel,
  }
}

export function dashboardLogin(code: string) {
  return code ? `/login?redirect=${encodeURIComponent(`/dashboard?connect=${encodeURIComponent(code)}`)}` : '/login'
}

export function captureDestination(repo: string | null | undefined, connected: boolean, optedIn: string) {
  return repo && connected && optedIn === repo
    ? { post_to_github: true, github_repo: repo }
    : { post_to_github: false }
}

export function cardChanges<T extends { revision: number }>(base: T, draft: Partial<T>) {
  const changes: Partial<T> = {}
  for (const key of Object.keys(draft) as Array<keyof T>) {
    if (JSON.stringify(base[key] ?? null) !== JSON.stringify(draft[key] ?? null))
      changes[key] = draft[key]
  }
  return { ...changes, revision: base.revision }
}

export async function bulkUpdate(selection: number[], send: (batch: number[]) => Promise<BulkResult>) {
  const ids = [...new Set(selection)]
  const pending = new Set(ids)
  const errors: string[] = []
  for (let offset = 0; offset < ids.length; offset += 100) {
    const chunk = ids.slice(offset, offset + 100)
    try {
      const result = await send(chunk)
      for (const id of result.changedIds) {
        if (chunk.includes(id) && !result.skippedIds.includes(id))
          pending.delete(id)
      }
      errors.push(...result.errors)
    }
    catch (err) {
      errors.push(err instanceof Error ? err.message : 'Bulk update failed')
      break
    }
  }
  return { updated: ids.length - pending.size, remaining: [...pending], errors }
}

export function insertionIndex(lane: { id: number }[], moving: number, before?: number) {
  const from = lane.findIndex(card => card.id === moving)
  const target = lane.findIndex(card => card.id === before)
  const index = target < 0 ? lane.length : target
  return from >= 0 && from < index ? index - 1 : index
}

interface SprintTotals {
  total: number
  done: number
  pointsDone: number
  pointsTotal: number
}

export function groupByColumn<T extends { column_id: number }>(cards: T[]) {
  const columns = new Map<number, T[]>()
  for (const card of cards) {
    const list = columns.get(card.column_id) ?? []
    list.push(card)
    columns.set(card.column_id, list)
  }
  return columns
}

export function indexBoard<T extends Pick<PhqCard, 'column_id' | 'sprint_id' | 'story_points'>>(cards: T[], closed: Set<number>) {
  const totals = new Map<number, SprintTotals>()
  const sprints = new Map<number | null, T[]>()
  for (const card of cards) {
    const id = card.sprint_id
    const list = sprints.get(id) ?? []
    list.push(card)
    sprints.set(id, list)
    if (id === null)
      continue
    const value = totals.get(id) ?? { total: 0, done: 0, pointsDone: 0, pointsTotal: 0 }
    value.total++
    value.pointsTotal += Number(card.story_points || 0)
    if (closed.has(card.column_id)) {
      value.done++
      value.pointsDone += Number(card.story_points || 0)
    }
    totals.set(id, value)
  }
  return { columns: groupByColumn(cards), totals, sprints }
}

export function sprintTotals(sprint: SprintHistory & { status: string }, live?: SprintTotals) {
  const historical = sprint.status === 'completed' && sprint.committed_cards != null
  const total = historical ? Number(sprint.committed_cards) : live?.total ?? 0
  const done = historical ? Number(sprint.delivered_cards ?? 0) : live?.done ?? 0
  const pointsTotal = historical ? Number(sprint.committed_points ?? 0) : live?.pointsTotal ?? 0
  const pointsDone = historical ? Number(sprint.delivered_points ?? 0) : live?.pointsDone ?? 0
  return { total, done, pointsDone, pointsTotal, pct: sprintPercentage(total, done, pointsTotal, pointsDone), measure: pointsTotal > 0 ? 'points' : 'cards' }
}

export function focusCard(id: number) {
  document.querySelector<HTMLElement>(`[data-card-id="${id}"]`)?.focus()
}

export function dashboardFocus() {
  let previous: HTMLElement | null = null
  function reset() {
    previous?.focus()
    previous = null
  }
  function activate(id: string) {
    const dialog = document.getElementById(id)
    if (!dialog)
      return
    if (!previous && document.activeElement instanceof HTMLElement)
      previous = document.activeElement
    const target = dialog.querySelector<HTMLElement>('[data-initial-focus]') ?? dialog
    target.focus()
  }
  function trap(event: KeyboardEvent) {
    if (event.key !== 'Tab' || !(event.currentTarget instanceof HTMLElement))
      return
    const root = event.currentTarget
    const controls = Array.from(root.querySelectorAll<HTMLElement>('input, textarea, select, a[href], button, [tabindex]'))
      .filter(el => !el.matches(':disabled') && el.tabIndex >= 0 && el.getClientRects().length)
    if (!controls.length || event.target === root || event.target === (event.shiftKey ? controls[0] : controls.at(-1))) {
      event.preventDefault()
      const target = event.shiftKey ? controls.at(-1) : controls[0]
      target?.focus()
    }
  }
  return { reset, activate, trap }
}

/** Scale every row to the same set of calendar days, including the final day. */
export function roadmapAxis(sprints: { id: number, name: string, start_date: string | null, end_date: string | null }[], cards: PhqCard[], now = new Date()) {
  const ranges = sprints.flatMap((sprint) => {
    const start = Date.parse(sprint.start_date || '')
    const end = Date.parse(sprint.end_date || '')
    return Number.isFinite(start) && end >= start ? [{ sprint, start, end }] : []
  })
  const milestones = cards.flatMap((card) => {
    const day = Date.parse(card.due_date || '')
    return Number.isFinite(day) ? [{ card, day }] : []
  })
  const dates = [...ranges.flatMap(range => [range.start, range.end]), ...milestones.map(m => m.day)]
  if (!dates.length)
    return { ticks: [], gridTicks: [], todayPct: null, ranges: [], milestones: [] }
  const first = dates.reduce((a, b) => Math.min(a, b))
  const last = dates.reduce((a, b) => Math.max(a, b))
  const day = 86400000
  const width = last - first + day
  const pct = (delta: number) => 100 * delta / width
  const ticks = Array.from(new Set([first, first + Math.floor((last - first) / (day * 2)) * day, last]))
    .map(value => new Date(value).toISOString().slice(0, 10))
  const totalDays = Math.max(1, Math.round(width / day))
  const stepDays = totalDays <= 21 ? 3 : totalDays <= 60 ? 7 : totalDays <= 180 ? 14 : 30
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const gridTicks: Array<{ label: string, pct: number }> = []
  for (let ts = first; ts <= last; ts += stepDays * day) {
    const d = new Date(ts)
    gridTicks.push({
      label: `${months[d.getUTCMonth()]} ${d.getUTCDate()}`,
      pct: Math.min(98, Math.max(0, pct(ts - first))),
    })
  }
  const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())
  const todayPct = todayUtc >= first && todayUtc <= last + day
    ? Math.min(100, Math.max(0, pct(todayUtc - first + day / 2)))
    : null
  return {
    ticks,
    gridTicks,
    todayPct,
    ranges: ranges.map(({ sprint, start, end }) => ({
      ...sprint,
      style: `left: ${pct(start - first)}%; width: ${pct(end - start + day)}%`,
    })),
    milestones: milestones.map(({ card, day: due }) => ({
      card,
      style: `left: ${pct(due - first + day / 2)}%`,
    })),
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function formatInlineMarkdown(escaped: string): string {
  return escaped
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>')
}

export function renderMarkdownSafe(markdown: string | null | undefined): string {
  const raw = String(markdown || '').replace(/\r\n?/g, '\n').trim()
  if (!raw)
    return ''
  const lines = raw.split('\n')
  const out: string[] = []
  let inCode = false
  let codeLines: string[] = []
  let inUl = false
  let inOl = false

  const closeLists = () => {
    if (inUl) {
      out.push('</ul>')
      inUl = false
    }
    if (inOl) {
      out.push('</ol>')
      inOl = false
    }
  }

  for (const line of lines) {
    if (line.trim().startsWith('```')) {
      closeLists()
      if (inCode) {
        out.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`)
        codeLines = []
        inCode = false
      }
      else {
        inCode = true
      }
      continue
    }
    if (inCode) {
      codeLines.push(line)
      continue
    }
    const trimmed = line.trim()
    if (!trimmed) {
      closeLists()
      continue
    }
    const heading = trimmed.match(/^(#{1,3})\s+(.+)$/)
    if (heading && heading[1] && heading[2]) {
      closeLists()
      const level = heading[1].length
      out.push(`<h${level}>${formatInlineMarkdown(escapeHtml(heading[2]))}</h${level}>`)
      continue
    }
    if (trimmed.startsWith('> ')) {
      closeLists()
      out.push(`<blockquote>${formatInlineMarkdown(escapeHtml(trimmed.slice(2)))}</blockquote>`)
      continue
    }
    const ulMatch = trimmed.match(/^[-*]\s+(.+)$/)
    if (ulMatch && ulMatch[1]) {
      if (inOl) {
        out.push('</ol>')
        inOl = false
      }
      if (!inUl) {
        out.push('<ul>')
        inUl = true
      }
      out.push(`<li>${formatInlineMarkdown(escapeHtml(ulMatch[1]))}</li>`)
      continue
    }
    const olMatch = trimmed.match(/^\d+\.\s+(.+)$/)
    if (olMatch && olMatch[1]) {
      if (inUl) {
        out.push('</ul>')
        inUl = false
      }
      if (!inOl) {
        out.push('<ol>')
        inOl = true
      }
      out.push(`<li>${formatInlineMarkdown(escapeHtml(olMatch[1]))}</li>`)
      continue
    }
    closeLists()
    out.push(`<p>${formatInlineMarkdown(escapeHtml(trimmed))}</p>`)
  }
  if (inCode)
    out.push(`<pre><code>${escapeHtml(codeLines.join('\n'))}</code></pre>`)
  closeLists()
  return out.join('')
}
