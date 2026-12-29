import type { CommandEntry } from '../../resources/native/desktop/command-menu'
import { describe, expect, it } from 'bun:test'
import { rankCommands } from '../../resources/native/desktop/command-menu'

const entries: CommandEntry[] = [
  { id: 'board', group: 'Go to', label: 'Board', keywords: 'open page' },
  { id: 'list', group: 'Go to', label: 'List' },
  { id: 'home-os', group: 'Projects', label: 'HomeOS', meta: 'HOS' },
  { id: 'zig-js', group: 'Projects', label: 'zig-js', meta: 'ZJS' },
  { id: 'dtsx', group: 'Projects', label: 'dtsx', meta: 'DTSX' },
  { id: 'export', group: 'Actions', label: 'Export Board as CSV' },
  { id: 'issue', group: 'All issues', label: 'Crash on launch', meta: 'APP-9', found: true },
]
const ids = (query: string): string[] => rankCommands(entries, query).map(entry => entry.id)

describe('the command menu', () => {
  it('lists everything in order while nothing is typed', () => {
    expect(ids('')).toEqual(entries.map(entry => entry.id))
    expect(ids('  ')).toHaveLength(entries.length)
  })

  it('puts the closest match first and keeps each group in one piece', () => {
    expect(ids('board').slice(0, 2)).toEqual(['board', 'export'])
    expect(ids('dts')[0]).toBe('dtsx')
    const groups = rankCommands(entries, 'o').map(entry => entry.group)
    expect(groups.filter((group, index) => group !== groups[index - 1])).toHaveLength(new Set(groups).size)
  })

  it('finds a project however its name is typed, or by its key', () => {
    expect(ids('zigjs')[0]).toBe('zig-js')
    expect(ids('zig js')[0]).toBe('zig-js')
    expect(ids('home os')[0]).toBe('home-os')
    expect(ids('zjs')[0]).toBe('zig-js')
  })

  it('keeps what the server found, after the matches on screen', () => {
    expect(ids('segfault')).toEqual(['issue'])
    expect(ids('board').at(-1)).toBe('issue')
  })
})
