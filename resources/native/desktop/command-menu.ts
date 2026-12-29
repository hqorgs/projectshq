/**
 * The command menu's order. With nothing typed it lists the groups as given. Once
 * something is typed, the closest match comes first and brings its group with it.
 */

export interface CommandEntry {
  id: string
  group: string
  label: string
  /** Other words that find it. */
  keywords?: string
  meta?: string
  /** Found by the server, which also searches descriptions the label does not show. */
  found?: boolean
}

const squash = (value: string): string => value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

/** How well an entry answers a query, or 0 when it does not. */
export function commandScore(entry: CommandEntry, query: string): number {
  const typed = query.trim().toLowerCase()
  if (!typed)
    return 1
  const label = entry.label.toLowerCase()
  const plain = squash(typed)
  // "zigjs" is zig-js, and "home os" is HomeOS.
  if (label === typed || (plain && squash(label) === plain))
    return 100
  if (entry.meta?.toLowerCase() === typed)
    return 95
  if (label.startsWith(typed) || (plain && squash(label).startsWith(plain)))
    return 80
  if (label.split(/[^\p{L}\p{N}]+/u).some(word => word.startsWith(typed)))
    return 60
  if (label.includes(typed))
    return 40
  const all = `${label} ${entry.group} ${entry.keywords ?? ''} ${entry.meta ?? ''}`.toLowerCase()
  if (typed.split(/\s+/).every(word => all.includes(word)))
    return 20
  return entry.found ? 10 : 0
}

export function rankCommands<T extends CommandEntry>(entries: readonly T[], query: string): T[] {
  const groups = new Map<string, { best: number, items: Array<{ entry: T, score: number }> }>()
  for (const entry of entries) {
    const score = commandScore(entry, query)
    if (!score)
      continue
    const group = groups.get(entry.group) ?? { best: 0, items: [] }
    group.best = Math.max(group.best, score)
    group.items.push({ entry, score })
    groups.set(entry.group, group)
  }
  // Both sorts are stable, so equal matches keep the order they came in.
  return [...groups.values()]
    .sort((a, b) => b.best - a.best)
    .flatMap(group => group.items.sort((a, b) => b.score - a.score).map(item => item.entry))
}
