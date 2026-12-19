import type { BoardSummary, CardIdentity } from './contracts'

interface BoardPage {
  board: BoardSummary
  columns: unknown[]
  cards: CardIdentity[]
  sprints: unknown[]
  nextOffset?: number | null
}

// Keep counts, WIP indicators and filters complete while paging only summaries.
// Do not install a partial snapshot after cancellation or a malformed response.
export async function loadBoardPages<T extends BoardPage>(boardId: number, read: (url: string) => Promise<T>): Promise<T> {
  const ids = new Set<number>()
  let result: T | undefined
  let offset = 0
  for (;;) {
    const page = await read(`/api/boards/${boardId}?compact=1&limit=250&offset=${offset}`)
    if (page.board?.id !== boardId || !Array.isArray(page.columns) || !Array.isArray(page.cards) || !Array.isArray(page.sprints))
      throw new Error('Invalid board response')
    for (const card of page.cards) {
      if (card.board_id !== boardId || !Number.isSafeInteger(card.id) || ids.has(card.id))
        throw new Error('Board changed during loading. Refresh and try again.')
      ids.add(card.id)
    }
    if (result)
      result.cards.push(...page.cards)
    else
      result = { ...page, cards: [...page.cards] }
    if (page.nextOffset == null) {
      result.nextOffset = null
      return result
    }
    if (page.nextOffset !== ids.size || page.nextOffset <= offset)
      throw new Error('Invalid board page offset')
    offset = page.nextOffset
  }
}

export function sprintPercentage(total: number, done: number, points: number, delivered: number): number {
  const fraction = points > 0 ? delivered / points : total > 0 ? done / total : 0
  return Math.round(fraction * 100)
}
