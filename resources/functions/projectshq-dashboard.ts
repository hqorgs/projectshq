import { sprintPercentage } from '../shared/board'
import type { BulkResult, SprintHistory } from '../shared/contracts'
import type { PhqBurndownPoint, PhqCard, PhqColumn, PhqSprint } from './projectshq-api'
import { formatShortDate } from './projectshq-api'

export function localToday(now = new Date()): string {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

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
    let list = columns.get(card.column_id)
    if (!list) {
      list = []
      columns.set(card.column_id, list)
    }
    list.push(card)
  }
  return columns
}

/** How many cards a lane draws at first, and how many more each time it is scrolled near its end. */
export const LANE_BATCH = 40

/**
 * The cards of a lane worth drawing: the first `limit`, and the focused card
 * wherever it is, so the keyboard and a card just moved are never out of sight.
 */
export function laneWindow<T extends { id: number }>(cards: T[], limit: number, focusedId: number | null = null): T[] {
  if (cards.length <= limit)
    return cards
  const shown = cards.slice(0, limit)
  const focused = focusedId === null ? undefined : cards.find((card, index) => index >= limit && card.id === focusedId)
  if (focused)
    shown.push(focused)
  return shown
}

export function indexBoard<T extends Pick<PhqCard, 'column_id' | 'sprint_id' | 'story_points'>>(cards: T[], closed: Set<number>) {
  const columns = new Map<number, T[]>()
  const totals = new Map<number, SprintTotals>()
  const sprints = new Map<number | null, T[]>()
  for (const card of cards) {
    let colList = columns.get(card.column_id)
    if (!colList) {
      colList = []
      columns.set(card.column_id, colList)
    }
    colList.push(card)

    const id = card.sprint_id
    let sprintList = sprints.get(id)
    if (!sprintList) {
      sprintList = []
      sprints.set(id, sprintList)
    }
    sprintList.push(card)
    if (id === null)
      continue
    let value = totals.get(id)
    if (!value) {
      value = { total: 0, done: 0, pointsDone: 0, pointsTotal: 0 }
      totals.set(id, value)
    }
    value.total++
    const pts = Number(card.story_points || 0)
    value.pointsTotal += pts
    if (closed.has(card.column_id)) {
      value.done++
      value.pointsDone += pts
    }
  }
  return { columns, totals, sprints }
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

export type RoadmapZoom = 'fit' | 'month' | 'quarter' | 'year'

/** Scale every row to the same set of calendar days, including the final day. */
export function roadmapAxis(
  sprints: { id: number, name: string, start_date: string | null, end_date: string | null }[],
  cards: PhqCard[],
  now = new Date(),
  zoom: RoadmapZoom = 'fit',
) {
  const ranges: Array<{ sprint: { id: number, name: string, start_date: string | null, end_date: string | null }, start: number, end: number }> = []
  let rawFirst = Infinity
  let rawLast = -Infinity
  for (const sprint of sprints) {
    const start = Date.parse(sprint.start_date || '')
    const end = Date.parse(sprint.end_date || '')
    if (Number.isFinite(start) && end >= start) {
      ranges.push({ sprint, start, end })
      if (start < rawFirst)
        rawFirst = start
      if (end > rawLast)
        rawLast = end
    }
  }
  const milestones: Array<{ card: PhqCard, day: number }> = []
  for (const card of cards) {
    const dayTs = Date.parse(card.due_date || '')
    if (Number.isFinite(dayTs)) {
      milestones.push({ card, day: dayTs })
      if (dayTs < rawFirst)
        rawFirst = dayTs
      if (dayTs > rawLast)
        rawLast = dayTs
    }
  }
  if (!Number.isFinite(rawFirst))
    return { ticks: [], gridTicks: [], todayPct: null, ranges: [], milestones: [] }
  const day = 86400000
  const minSpanDays = zoom === 'year' ? 365 : zoom === 'quarter' ? 90 : zoom === 'month' ? 30 : 0
  let first = rawFirst
  let last = rawLast
  const rawSpanDays = Math.round((rawLast - rawFirst) / day) + 1
  if (minSpanDays > 0 && rawSpanDays < minSpanDays) {
    const pad = Math.floor((minSpanDays - rawSpanDays) / 2)
    first = rawFirst - pad * day
    last = first + (minSpanDays - 1) * day
  }
  const width = last - first + day
  const pct = (delta: number) => 100 * delta / width
  const ticks = Array.from(new Set([first, first + Math.floor((last - first) / (day * 2)) * day, last]))
    .map(value => new Date(value).toISOString().slice(0, 10))
  const totalDays = Math.max(1, Math.round(width / day))
  const stepDays = zoom === 'year' ? 30 : zoom === 'month' ? 3 : totalDays <= 21 ? 3 : totalDays <= 60 ? 7 : totalDays <= 180 ? 14 : 30
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const gridTicks: Array<{ at: number, label: string, pct: number }> = []
  for (let ts = first; ts <= last; ts += stepDays * day) {
    const d = new Date(ts)
    gridTicks.push({
      at: ts,
      label: zoom === 'year' ? `${months[d.getUTCMonth()]} '${String(d.getUTCFullYear()).slice(2)}` : `${months[d.getUTCMonth()]} ${d.getUTCDate()}`,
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
      style: `left: ${Math.max(0, pct(start - first))}%; width: ${Math.min(100, pct(end - start + day))}%`,
    })),
    milestones: milestones.map(({ card, day: due }) => ({
      card,
      style: `left: ${Math.min(99, Math.max(1, pct(due - first + day / 2)))}%`,
    })),
  }
}

/** Build SVG polyline/area paths for a cycle scope-and-completion burndown chart. */
export function buildBurndownSvg(points: PhqBurndownPoint[], totalScope: number) {
  if (!points.length)
    return null
  const w = 440
  const h = 110
  const padX = 8
  const padY = 10
  const innerW = w - padX * 2
  const innerH = h - padY * 2
  const maxY = Math.max(1, totalScope, ...points.map(p => Math.max(p.scope, p.ideal, p.completed ?? 0)))
  const xFor = (idx: number) => padX + (points.length === 1 ? innerW : (idx / (points.length - 1)) * innerW)
  const yFor = (val: number) => padY + innerH - (Math.max(0, val) / maxY) * innerH

  const idealPts = points.map((p, i) => `${xFor(i).toFixed(1)},${yFor(p.ideal).toFixed(1)}`).join(' ')
  const actualEntries = points
    .map((p, i) => p.completed === null ? null : { x: xFor(i), y: yFor(p.completed) })
    .filter((entry): entry is { x: number, y: number } => entry !== null)
  const completedPath = actualEntries.map(e => `${e.x.toFixed(1)},${e.y.toFixed(1)}`).join(' ')
  const completedArea = actualEntries.length
    ? `${actualEntries[0]!.x.toFixed(1)},${(padY + innerH).toFixed(1)} ${completedPath} ${actualEntries[actualEntries.length - 1]!.x.toFixed(1)},${(padY + innerH).toFixed(1)}`
    : ''

  return {
    width: w,
    height: h,
    scopeY: Number(yFor(totalScope).toFixed(1)),
    idealPath: idealPts,
    completedPath,
    completedArea,
    startLabel: formatShortDate(points[0]?.date),
    endLabel: formatShortDate(points[points.length - 1]?.date),
  }
}

/** Toggle the Nth GFM task list item (`- [ ]` / `- [x]`) in a Markdown string. */
export function toggleMarkdownTask(markdown: string, taskIndex: number): string {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  let idx = 0
  for (let i = 0; i < lines.length; i++) {
    const match = lines[i]?.match(/^(\s*[-*]\s+\[)([ xX])(\]\s+.*)$/)
    if (match) {
      if (idx === taskIndex) {
        lines[i] = `${match[1]}${match[2] === ' ' ? 'x' : ' '}${match[3]}`
        break
      }
      idx++
    }
  }
  return lines.join('\n')
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

const NON_ISSUE_KEY_PREFIXES = new Set([
  'UTF', 'SHA', 'ISO', 'RFC', 'HTTP', 'HTTPS', 'TLS', 'SSL', 'AES', 'RSA', 'MD', 'CSS', 'HTML', 'XML', 'JSON',
  'EC', 'IP', 'TCP', 'UDP', 'DNS', 'SQL', 'API', 'SDK', 'CLI', 'CPU', 'GPU', 'RAM', 'SSD', 'URL', 'URI', 'UUID',
])

function formatInlineMarkdown(escaped: string): string {
  const codeSpans: string[] = []
  let out = escaped.replace(/`([^`]+)`/g, (_, code: string) => {
    const idx = codeSpans.push(`<code>${code}</code>`) - 1
    return `\u0000CODE${idx}\u0000`
  })
  const linkSpans: string[] = []
  const stashLink = (html: string) => {
    const idx = linkSpans.push(html) - 1
    return `\u0000LINK${idx}\u0000`
  }
  out = out.replace(/!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)/g, (_, alt: string, url: string) =>
    stashLink(`<img src="${url}" alt="${alt}" loading="lazy" />`))
  out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, text: string, url: string) =>
    stashLink(`<a href="${url}" target="_blank" rel="noreferrer">${text}</a>`))
  out = out.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, (_, prefix: string, url: string) =>
    `${prefix}${stashLink(`<a href="${url}" target="_blank" rel="noreferrer">${url}</a>`)}`)
  out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>')
  out = out.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, '$1<em>$2</em>')
  out = out.replace(/(^|[\s(])@([a-zA-Z0-9][a-zA-Z0-9._-]{1,31})\b/g, '$1<span class="phq-md-mention">@$2</span>')
  out = out.replace(/\b([A-Z][A-Z0-9]{1,7})-(\d+)\b/g, (full: string, prefix: string) =>
    NON_ISSUE_KEY_PREFIXES.has(prefix) ? full : `<button type="button" class="phq-md-issue-link" data-issue-ref="${full}">${full}</button>`)
  out = out.replace(/\u0000LINK(\d+)\u0000/g, (_, idx: string) => linkSpans[Number(idx)] ?? '')
  return out.replace(/\u0000CODE(\d+)\u0000/g, (_, idx: string) => codeSpans[Number(idx)] ?? '')
}

export function wrapMarkdownSelection(text: string, start: number, end: number, before: string, after = before, placeholder = 'text'): { value: string, start: number, end: number } {
  const s = Math.max(0, Math.min(start, text.length))
  const e = Math.max(s, Math.min(end, text.length))
  const selected = text.slice(s, e) || placeholder
  const next = `${text.slice(0, s)}${before}${selected}${after}${text.slice(e)}`
  const selStart = s + before.length
  return { value: next, start: selStart, end: selStart + selected.length }
}

const markdownCache = new Map<string, string>()
const MAX_MARKDOWN_CACHE = 256

export function renderMarkdownSafe(markdown: string | null | undefined): string {
  const raw = String(markdown || '').replace(/\r\n?/g, '\n').trim()
  if (!raw)
    return ''
  const cached = markdownCache.get(raw)
  if (cached !== undefined) {
    // Refresh LRU order
    markdownCache.delete(raw)
    markdownCache.set(raw, cached)
    return cached
  }
  const lines = raw.split('\n')
  const out: string[] = []
  let inCode = false
  let codeLang = ''
  let codeLines: string[] = []
  let inUl = false
  let inOl = false
  let taskIndex = 0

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

  const flushCode = () => {
    const codeText = escapeHtml(codeLines.join('\n'))
    const label = escapeHtml(codeLang || 'code')
    out.push(`<div class="phq-code-wrap"><div class="phq-code-bar"><span>${label}</span><button type="button" class="hover:text-ink transition-colors duration-150 ease-in-out motion-reduce:transition-none" data-copy-code="1">Copy</button></div><pre><code>${codeText}</code></pre></div>`)
    codeLines = []
    codeLang = ''
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? ''
    if (line.trim().startsWith('```')) {
      closeLists()
      if (inCode) {
        flushCode()
        inCode = false
      }
      else {
        codeLang = line.trim().slice(3).trim()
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
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      closeLists()
      out.push('<hr />')
      continue
    }
    const nextLine = (lines[i + 1] ?? '').trim()
    if (trimmed.includes('|') && /^\|?[\s:-]+\|[\s|:-]+$/.test(nextLine)) {
      closeLists()
      const parseCells = (row: string) => row.replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => formatInlineMarkdown(escapeHtml(cell.trim())))
      const headers = parseCells(trimmed)
      i += 1
      const bodyRows: string[][] = []
      while (i + 1 < lines.length && (lines[i + 1] ?? '').trim().includes('|')) {
        i += 1
        bodyRows.push(parseCells((lines[i] ?? '').trim()))
      }
      const thead = `<thead><tr>${headers.map(h => `<th>${h}</th>`).join('')}</tr></thead>`
      const tbody = bodyRows.length ? `<tbody>${bodyRows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody>` : ''
      out.push(`<table>${thead}${tbody}</table>`)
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
    const taskMatch = trimmed.match(/^[-*]\s+\[([ xX])\]\s+(.+)$/)
    if (taskMatch && taskMatch[1] && taskMatch[2]) {
      if (inOl) {
        out.push('</ol>')
        inOl = false
      }
      if (!inUl) {
        out.push('<ul>')
        inUl = true
      }
      const checked = taskMatch[1].toLowerCase() === 'x'
      const idx = taskIndex++
      out.push(`<li class="phq-md-task"><input type="checkbox" data-md-task="${idx}"${checked ? ' checked' : ''} /><span>${formatInlineMarkdown(escapeHtml(taskMatch[2]))}</span></li>`)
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
    flushCode()
  closeLists()
  const html = out.join('')
  if (markdownCache.size >= MAX_MARKDOWN_CACHE) {
    const oldest = markdownCache.keys().next().value
    if (oldest !== undefined)
      markdownCache.delete(oldest)
  }
  markdownCache.set(raw, html)
  return html
}

export type DashboardOrder = 'manual' | 'priority' | 'due' | 'created' | 'updated' | 'estimate' | 'title'
export type DashboardGroupBy = 'status' | 'priority' | 'assignee' | 'sprint' | 'none'
export type DashboardSwimlaneBy = 'none' | 'assignee' | 'priority'

export interface DashboardListGroup {
  id: string
  numericColId: number | null
  label: string
  column?: PhqColumn
  priority?: PhqCard['priority']
  cards: PhqCard[]
}

export interface DashboardSwimlane {
  key: string
  label: string
  cards: PhqCard[]
  byColumn: Map<number, PhqCard[]>
}

const PRIORITY_SORT_RANK: Record<string, number> = { urgent: 0, high: 1, medium: 2, low: 3 }

export function compileSmartSearch(rawQuery: string): string[] {
  return rawQuery.trim().toLowerCase().split(/\s+/).filter(Boolean)
}

export function matchesSmartSearchTokens(card: PhqCard, tokens: string[], currentUserId: number | null, todayYmd = localToday()): boolean {
  if (!tokens.length)
    return true
  let labels: string[] | undefined
  let hay: string | undefined
  for (const tok of tokens) {
    if (tok === 'is:urgent' || tok === 'is:high' || tok === 'is:medium' || tok === 'is:low') {
      if (card.priority !== tok.slice(3))
        return false
      continue
    }
    if (tok === 'has:github' || tok === 'is:github') {
      if (!card.github_issue_number)
        return false
      continue
    }
    if (tok === 'has:due') {
      if (!card.due_date)
        return false
      continue
    }
    if (tok === 'is:overdue') {
      if (!card.due_date || card.due_date.slice(0, 10) >= todayYmd)
        return false
      continue
    }
    if (tok === 'assignee:me' || tok === 'is:mine') {
      if (!currentUserId || card.assignee_user_id !== currentUserId)
        return false
      continue
    }
    if (tok === 'is:unassigned' || tok === 'assignee:none' || tok === 'assignee:unassigned') {
      if (card.assignee_user_id)
        return false
      continue
    }
    if (tok.startsWith('label:')) {
      const want = tok.slice(6)
      labels ??= (card.labels || []).map(l => l.name.toLowerCase())
      if (want && !labels.some(l => l.includes(want)))
        return false
      continue
    }
    if (hay === undefined) {
      labels ??= (card.labels || []).map(l => l.name.toLowerCase())
      hay = `${card.card_key} ${card.title} ${card.description || ''} ${card.github_repo || ''} ${card.assignee_name || ''} ${labels.join(' ')}`.toLowerCase()
    }
    if (!hay.includes(tok))
      return false
  }
  return true
}

export function matchesSmartSearch(card: PhqCard, rawQuery: string, currentUserId: number | null, todayYmd = localToday()): boolean {
  return matchesSmartSearchTokens(card, compileSmartSearch(rawQuery), currentUserId, todayYmd)
}

const titleCollator = typeof Intl !== 'undefined' && typeof Intl.Collator === 'function'
  ? new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
  : null

function cmpIsoAsc(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

export function sortDashboardCards(list: PhqCard[], order: DashboardOrder, dir: 'asc' | 'desc' = 'asc'): PhqCard[] {
  if (order === 'manual')
    return dir === 'desc' ? [...list].reverse() : list
  const mult = dir === 'desc' ? -1 : 1
  if (order === 'priority')
    return [...list].sort((a, b) => ((PRIORITY_SORT_RANK[a.priority] ?? 2) - (PRIORITY_SORT_RANK[b.priority] ?? 2)) * mult)
  if (order === 'due')
    return [...list].sort((a, b) => cmpIsoAsc(a.due_date || '9999-12-31', b.due_date || '9999-12-31') * mult)
  if (order === 'created')
    return [...list].sort((a, b) => cmpIsoAsc(b.created_at || '', a.created_at || '') * mult)
  if (order === 'updated')
    return [...list].sort((a, b) => cmpIsoAsc(b.updated_at || b.created_at || '', a.updated_at || a.created_at || '') * mult)
  if (order === 'estimate')
    return [...list].sort((a, b) => (Number(b.story_points ?? -1) - Number(a.story_points ?? -1)) * mult)
  return [...list].sort((a, b) => (titleCollator ? titleCollator.compare(a.title, b.title) : a.title.localeCompare(b.title)) * mult)
}

export function buildListGroups(
  filtered: PhqCard[],
  columns: PhqColumn[],
  sprints: PhqSprint[],
  groupBy: DashboardGroupBy,
  showEmpty: boolean,
): DashboardListGroup[] {
  if (groupBy === 'none') {
    return [{ id: 'all', numericColId: columns[0]?.id ?? null, label: 'All Issues', cards: filtered }]
  }
  if (groupBy === 'priority') {
    const order: Array<{ key: PhqCard['priority'], label: string }> = [
      { key: 'urgent', label: 'Urgent' },
      { key: 'high', label: 'High' },
      { key: 'medium', label: 'Medium' },
      { key: 'low', label: 'Low' },
    ]
    const byPrio = new Map<string, PhqCard[]>()
    for (const c of filtered) {
      const bucket = byPrio.get(c.priority)
      if (bucket) bucket.push(c)
      else byPrio.set(c.priority, [c])
    }
    const groups = order.map(p => ({
      id: `prio-${p.key}`,
      numericColId: null,
      label: p.label,
      priority: p.key,
      cards: byPrio.get(p.key) ?? [],
    }))
    return showEmpty ? groups : groups.filter(g => g.cards.length > 0)
  }
  if (groupBy === 'assignee') {
    const byName = new Map<string, PhqCard[]>()
    for (const c of filtered) {
      const key = c.assignee_name || 'Unassigned'
      const bucket = byName.get(key)
      if (bucket) bucket.push(c)
      else byName.set(key, [c])
    }
    return [...byName.entries()]
      .sort(([a], [b]) => (a === 'Unassigned' ? 1 : b === 'Unassigned' ? -1 : a.localeCompare(b)))
      .map(([name, groupCards]) => ({
        id: `assignee-${name}`,
        numericColId: null,
        label: name,
        cards: groupCards,
      }))
  }
  if (groupBy === 'sprint') {
    const bySprint = new Map<number | null, PhqCard[]>()
    for (const c of filtered) {
      const k = c.sprint_id ?? null
      const bucket = bySprint.get(k)
      if (bucket) bucket.push(c)
      else bySprint.set(k, [c])
    }
    const groups: DashboardListGroup[] = sprints.map(sp => ({
      id: `sprint-${sp.id}`,
      numericColId: null,
      label: sp.name,
      cards: bySprint.get(sp.id) ?? [],
    }))
    groups.push({
      id: 'sprint-backlog',
      numericColId: null,
      label: 'No Cycle (Backlog)',
      cards: bySprint.get(null) ?? [],
    })
    return showEmpty ? groups : groups.filter(g => g.cards.length > 0)
  }
  const byCol = groupByColumn(filtered)
  const groups = columns.map(col => ({
    id: `col-${col.id}`,
    numericColId: col.id,
    label: col.name,
    column: col,
    cards: byCol.get(col.id) ?? [],
  }))
  return showEmpty ? groups : groups.filter(g => g.cards.length > 0)
}

export function buildBoardSwimlanes(filtered: PhqCard[], swimlaneBy: DashboardSwimlaneBy): DashboardSwimlane[] {
  if (swimlaneBy === 'none')
    return [{ key: 'all', label: '', cards: filtered, byColumn: groupByColumn(filtered) }]
  if (swimlaneBy === 'priority') {
    const order: Array<{ key: PhqCard['priority'], label: string }> = [
      { key: 'urgent', label: 'Urgent' },
      { key: 'high', label: 'High' },
      { key: 'medium', label: 'Medium' },
      { key: 'low', label: 'Low' },
    ]
    const byPrio = new Map<string, PhqCard[]>()
    for (const c of filtered) {
      const bucket = byPrio.get(c.priority)
      if (bucket) bucket.push(c)
      else byPrio.set(c.priority, [c])
    }
    const lanes: DashboardSwimlane[] = []
    for (const p of order) {
      const laneCards = byPrio.get(p.key)
      if (laneCards && laneCards.length > 0)
        lanes.push({ key: p.key, label: p.label, cards: laneCards, byColumn: groupByColumn(laneCards) })
    }
    return lanes
  }
  const byAssignee = new Map<string, PhqCard[]>()
  for (const c of filtered) {
    const label = c.assignee_name || 'Unassigned'
    const bucket = byAssignee.get(label)
    if (bucket) bucket.push(c)
    else byAssignee.set(label, [c])
  }
  return [...byAssignee.entries()]
    .sort(([a], [b]) => (a === 'Unassigned' ? 1 : b === 'Unassigned' ? -1 : a.localeCompare(b)))
    .map(([label, laneCards]) => ({ key: label, label, cards: laneCards, byColumn: groupByColumn(laneCards) }))
}
