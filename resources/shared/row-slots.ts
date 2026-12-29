/**
 * Names the row each item of a list is drawn in. An item keeps its row for as long as it stays in
 * the list, wherever it moves to, and a new item takes over the row of one that left. Opening
 * another project then changes what the rows on screen say instead of building new ones.
 */
export interface RowSlots {
  /** Places a list. Lists with different names never share rows. */
  place: (list: number, ids: readonly number[]) => void
  /** The row an item of a placed list is drawn in. */
  key: (list: number, id: number) => string
  /** How many items a list was last placed with. */
  size: (list: number) => number
}

export function rowSlots(): RowSlots {
  const lists = new Map<number, Map<number, number>>()
  return {
    place(list, ids) {
      const before = lists.get(list) ?? new Map<number, number>()
      const staying = new Set(ids)
      const free: number[] = []
      let next = 0
      for (const [id, slot] of before) {
        next = Math.max(next, slot + 1)
        if (!staying.has(id))
          free.push(slot)
      }
      let taken = 0
      const after = new Map<number, number>()
      for (const id of ids)
        after.set(id, before.get(id) ?? free[taken++] ?? next++)
      lists.set(list, after)
    },
    key: (list, id) => `row-${list}-${lists.get(list)?.get(id) ?? `new-${id}`}`,
    size: list => lists.get(list)?.size ?? 0,
  }
}
