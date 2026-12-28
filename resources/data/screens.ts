/** Real screens of a demo workspace, in public/images/product as {name}-{light,dark}.webp, all 2000 px wide. */
import type { ProductScreen } from './features'

export const screens: Record<Exclude<ProductScreen, 'shortcuts'>, { height: number, alt: string }> = {
  board: { height: 800, alt: 'A project board with Triage, Backlog, Todo, In Progress and In Review columns. Cards show labels, linked GitHub issues, pull requests, points and due dates.' },
  list: { height: 1125, alt: 'The same project as a dense list, grouped by status, one row per issue.' },
  cycles: { height: 1125, alt: 'The active cycle with four of twelve issues done, a progress chart against the ideal pace and the issues in the cycle.' },
  roadmap: { height: 1125, alt: 'A timeline with three cycles as bars and due dates as markers, and a line for today.' },
  inbox: { height: 560, alt: 'The inbox with three unread notifications and a preview of the selected one.' },
  overview: { height: 1125, alt: 'The workspace overview with open, in progress and completed counts, the pipeline by status and issues that need attention.' },
  team: { height: 855, alt: 'Team workload with five people, their open, in progress, urgent and done counts, and the issues each one owns.' },
  github: { height: 690, alt: 'GitHub sync settings with a connected account and three repositories, each mapped to its own board.' },
  mine: { height: 560, alt: 'My issues, listing four assigned issues from three different projects.' },
  triage: { height: 560, alt: 'The triage queue with two new issues and buttons to accept, mark as duplicate, snooze or decline.' },
  search: { height: 640, alt: 'The command menu open over the board, listing issues that match the word payment across projects.' },
  drawer: { height: 1125, alt: 'An open issue with its description, relations, pull request status, comments and properties.' },
}
