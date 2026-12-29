/**
 * Hands back last time's object for every row that still says the same, so that a list
 * redraws only the rows that changed. Rows are compared one property deep.
 */
export function rowKeeper<T extends { id: string }>(): (rows: readonly T[]) => T[] {
  let kept = new Map<string, T>()
  return (rows) => {
    const next = new Map<string, T>()
    const result = rows.map((row) => {
      const before = kept.get(row.id)
      const same = before && sameRow(before, row) ? before : row
      next.set(row.id, same)
      return same
    })
    kept = next
    return result
  }
}

function sameRow(a: object, b: object): boolean {
  const names = Object.keys(b)
  return names.length === Object.keys(a).length
    && names.every(name => Object.is((a as Record<string, unknown>)[name], (b as Record<string, unknown>)[name]))
}
