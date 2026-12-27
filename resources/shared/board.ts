import type { BoardSummary, CardIdentity } from './contracts'

interface BoardPage {
  board: BoardSummary
  columns: unknown[]
  cards: CardIdentity[]
  sprints: unknown[]
  nextOffset?: number | null
  total?: number
}

const PAGE_SIZE = 250
const PAGES_AHEAD = 4

// The snapshot last put together from a first page, so pages that all came back
// unchanged give the same object and nothing downstream has to redraw.
const assembled = new WeakMap<object, { pages: unknown[], result: unknown }>()

// Keep counts, WIP indicators and filters complete while paging only summaries.
// Do not install a partial snapshot after cancellation or a malformed response.
export async function loadBoardPages<T extends BoardPage>(
  boardId: number,
  read: (url: string) => Promise<T>,
  options?: { limit?: number },
): Promise<T> {
  const pageLimit = Math.max(1, Math.min(2000, Math.trunc(options?.limit ?? PAGE_SIZE)))
  const ids = new Set<number>()
  const pages: T[] = []
  const ahead = new Map<number, Promise<T>>()
  const readPage = (from: number) => read(`/api/boards/${boardId}?compact=1&limit=${pageLimit}&offset=${from}${from > 0 ? '&meta=0' : ''}`)
  let result: T | undefined
  let total = 0
  let offset = 0
  for (;;) {
    const page = await (ahead.get(offset) ?? readPage(offset))
    if (page.board?.id !== boardId || !Array.isArray(page.columns) || !Array.isArray(page.cards) || !Array.isArray(page.sprints))
      throw new Error('Invalid board response')
    for (const card of page.cards) {
      if (card.board_id !== boardId || !Number.isSafeInteger(card.id) || ids.has(card.id))
        throw new Error('Board changed during loading. Refresh and try again.')
      ids.add(card.id)
    }
    pages.push(page)
    if (result) {
      result.cards.push(...page.cards)
    }
    else {
      result = { ...page, cards: [...page.cards] }
      // A server that does not count yet is still read one page at a time.
      total = Number(page.total) || 0
    }
    if (page.nextOffset == null) {
      result.nextOffset = null
      const last = assembled.get(pages[0]!)
      if (last && last.pages.length === pages.length && last.pages.every((kept, index) => kept === pages[index]))
        return last.result as T
      assembled.set(pages[0]!, { pages, result })
      return result
    }
    if (page.nextOffset !== ids.size || page.nextOffset <= offset)
      throw new Error('Invalid board page offset')
    offset = page.nextOffset
    for (let i = 0, next = offset; i < PAGES_AHEAD && next < total; i++, next += pageLimit) {
      if (ahead.has(next))
        continue
      const pending = readPage(next)
      // Reported where it is awaited; a load that stops early must not leave it unhandled.
      pending.catch(() => {})
      ahead.set(next, pending)
    }
  }
}

export function sprintPercentage(total: number, done: number, points: number, delivered: number): number {
  const fraction = points > 0 ? delivered / points : total > 0 ? done / total : 0
  return Math.round(fraction * 100)
}
