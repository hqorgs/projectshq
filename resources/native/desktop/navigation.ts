import type { DesktopMenuItem } from '@stacksjs/stx/native/desktop'

export type Destination = 'overview' | 'board' | 'list' | 'sprints' | 'team' | 'github' | 'roadmap' | 'inbox' | 'my-issues' | 'triage'

export interface DestinationItem {
  id: Destination
  label: string
  /** The page's own title, where the label alone would be too short. */
  title?: string
  /** The digit that opens it with the Command key. */
  key: string
  icon: string
}

/**
 * Every page of the desktop app, in the order of its shortcuts. The sidebar, the
 * tab bar, the Go menu and the command menu are all drawn from this list.
 */
export const destinationGroups: ReadonlyArray<{ header: string, items: readonly DestinationItem[] }> = [
  {
    header: 'Workspace',
    items: [
      { id: 'overview', label: 'Overview', key: '1', icon: 'square.grid.2x2' },
      { id: 'board', label: 'Board', title: 'Kanban Board', key: '2', icon: 'rectangle.3.group' },
      { id: 'list', label: 'List', key: '3', icon: 'list.bullet' },
      { id: 'sprints', label: 'Cycles', title: 'Cycles & Backlog', key: '4', icon: 'flag' },
      { id: 'team', label: 'Team', title: 'Team Boards', key: '5', icon: 'person.2' },
      { id: 'github', label: 'GitHub Sync', title: 'GitHub Two-Way Sync', key: '6', icon: 'arrow.triangle.2.circlepath' },
      { id: 'roadmap', label: 'Roadmap', title: 'Roadmap & Timeline', key: '7', icon: 'calendar' },
    ],
  },
  {
    header: 'For You',
    items: [
      { id: 'inbox', label: 'Inbox', key: '8', icon: 'tray' },
      { id: 'my-issues', label: 'My Issues', key: '9', icon: 'person.crop.circle' },
      { id: 'triage', label: 'Triage', key: '0', icon: 'tray.and.arrow.down' },
    ],
  },
]

export const destinations: readonly DestinationItem[] = destinationGroups.flatMap(group => group.items)

export function destinationFor(id: string): DestinationItem | undefined {
  return destinations.find(item => item.id === id)
}

/** The page a `nav-…` menu, Dock or menu bar command opens. */
export function destinationCommand(command: string): Destination | null {
  return command.startsWith('nav-') ? destinationFor(command.slice(4))?.id ?? null : null
}

/** The Go menu's pages, with a rule between the groups. */
export function destinationMenu(): DesktopMenuItem[] {
  return destinationGroups.flatMap((group, index) => [
    ...(index ? [{ separator: true }] : []),
    ...group.items.map(item => ({ id: `nav-${item.id}`, label: item.label, shortcut: `cmd+${item.key}`, icon: item.icon })),
  ])
}
