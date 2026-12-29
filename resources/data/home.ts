/**
 * Scene data for the homepage's cinema-bento layout.
 *
 * The view stays a template: every animated line, tab, step and pillar is
 * declared here as plain data, highlighted on the server, and timed on one
 * millisecond clock so the desktop window and the phone tell one story in
 * lockstep. The CSS reads three custom properties per line (`--delay`,
 * `--chars`, `--dur`) and does the rest; nothing here runs in the browser.
 *
 * Honesty notes, because this is marketing copy:
 * - There is no ProjectsHQ command line tool. An agent or a script files an
 *   issue with a personal access token and `POST /api/boards/:id/cards`, which
 *   answers `{ card: { card_key, ... } }` (app/Actions/Cards/CreateCardAction.ts)
 *   and takes `sprint_id` and `story_points` in the same body.
 * - A pull request finds its card by the issue key in its branch, title or
 *   description (`cardKeysOfPullRequest` in app/Services/GitHub/inbound.ts).
 *   A draft moves the card to In Progress, ready for review to In Review,
 *   and a merge to Done. The activity lines paraphrase the summaries it writes.
 * - The inbox lists those moves for issues assigned to you (ListInboxAction).
 * - A cycle pushed to GitHub becomes a milestone (SyncSprintToGithubAction).
 * - The phone is the web app in a phone browser. There is no iOS app; the
 *   Mac app is a release candidate.
 */
import type { RowLine } from './highlight'
import { escapeHtml, highlightCli, highlightJson, highlightPrompt, highlightRow, highlightTs, visibleText } from './highlight'

/** Left-pane and right-pane character budgets, so nothing clips at 1440px or 390px. */
export const LEFT_BUDGET = 44
export const RIGHT_BUDGET = 28

/** One line of a panel, already highlighted, with its place on the clock. */
export interface TimedLine {
  html: string
  text: string
  kind: string
  delayMs: number
  chars: number
  durMs: number
  /** The three custom properties the CSS animates from, as an inline style value. */
  style: string
}

/** Typing speed: about 18ms a character, never faster than 260ms or slower than 900ms. */
export function typingDuration(chars: number): number {
  return Math.min(900, Math.max(260, chars * 18))
}

export function timed(html: string, delayMs: number, kind = 'line'): TimedLine {
  const text = visibleText(html)
  const chars = Math.max(1, text.length)
  const durMs = typingDuration(chars)
  return { html, text, kind, delayMs, chars, durMs, style: `--delay:${delayMs}ms;--chars:${chars};--dur:${durMs}ms` }
}

/** A value that appears at `inMs` and, unless it is the last one, leaves at `outMs`. */
export interface TimedState {
  label: string
  inMs: number
  outMs: number | null
  final: boolean
  style: string
}

export function states(list: Array<[string, number]>): TimedState[] {
  return list.map(([label, inMs], index) => {
    const next = list[index + 1]
    const outMs = next ? next[1] : null
    return { label, inMs, outMs, final: !next, style: `--in:${inMs}ms;--out:${outMs ?? 0}ms` }
  })
}

/** The colour an issue status carries, in the order a card moves through them. */
export type StatusTone = 'todo' | 'progress' | 'review' | 'done'

export function statusTone(label: string): StatusTone {
  if (label === 'Done')
    return 'done'
  if (label === 'In Review')
    return 'review'
  if (label === 'In Progress')
    return 'progress'
  return 'todo'
}

/** States for an issue status, each carrying the tone its badge is drawn in. */
export function statusStates(list: Array<[string, number]>): Array<TimedState & { tone: StatusTone }> {
  return states(list).map(state => ({ ...state, tone: statusTone(state.label) }))
}

// Hero: one issue, from an agent's request to a merged pull request

/** The beats of the story, on one clock. */
export const BEATS = {
  request: 600,
  created: 3350,
  branch: 4050,
  draft: 4900,
  ready: 5700,
  merge: 6300,
  synced: 7100,
} as const

const CYCLE_POINTS = 40

/** Desktop left pane: the terminal an agent works in. */
type TermKind = 'com' | 'cmd' | 'cont' | 'json' | 'out'

function termLine(kind: TermKind, text: string): string {
  if (kind === 'com')
    return `<span class="tok-com">${escapeHtml(text)}</span>`
  if (kind === 'cmd')
    return highlightPrompt(text)
  if (kind === 'cont')
    return highlightCli(text)
  if (kind === 'json')
    return highlightJson(text)
  return `<span class="term-out">${escapeHtml(text)}</span>`
}

const TERMINAL: Array<[TermKind, string, number]> = [
  ['com', '# PHQ=https://projectshq.org/api', 0],
  ['cmd', 'curl $PHQ/boards/1/cards \\', BEATS.request],
  ['cont', '  -H "Authorization: Bearer $TOKEN" \\', 1150],
  ['cont', '  --json \'{"title":"Checkout times out",', 1850],
  ['json', '    "sprint_id":14,"story_points":3}\'', 2600],
  ['json', '{"card":{"card_key":"WEB-142",...}}', BEATS.created],
  ['cmd', 'git switch -c web-142-checkout-timeout', BEATS.branch],
  ['cmd', 'gh pr create --draft --fill', BEATS.draft],
  ['cmd', 'gh pr ready', BEATS.ready],
  ['cmd', 'gh pr merge --squash', BEATS.merge],
]

export const terminalLines: TimedLine[] = TERMINAL.map(([kind, text, delay]) => timed(termLine(kind, text), delay, `term-line term-line--${kind}`))

/** The figures under the terminal, each stepping on the same clock. */
export const terminalStats = [
  { label: 'Cycle 14 scope', states: states([[`${CYCLE_POINTS - 3} pts`, 0], [`${CYCLE_POINTS} pts`, BEATS.created]]) },
  { label: 'In review', states: states([['2', 0], ['3', BEATS.ready], ['2', BEATS.merge]]) },
  { label: 'Done', states: states([['31 pts', 0], ['34 pts', BEATS.merge]]) },
]

/** Desktop right pane: the card, filling in as the work moves. */
export const cardKey = 'WEB-142'
export const cardTitle = 'Checkout times out'

export const cardStatus = statusStates([
  ['Todo', BEATS.created],
  ['In Progress', BEATS.draft + 250],
  ['In Review', BEATS.ready + 250],
  ['Done', BEATS.merge + 250],
])

/** The pull request field: empty until the branch is pushed, then each state of #318. */
export const cardPullRequest = states([
  ['None yet', 0],
  ['#318 draft', BEATS.draft + 250],
  ['#318 ready', BEATS.ready + 250],
  ['#318 merged', BEATS.merge + 250],
])

/** The fields that are set when the request lands. */
export const cardFields = [
  { label: 'Cycle', value: 'Cycle 14' },
  { label: 'Estimate', value: '3 points' },
  { label: 'Priority', value: 'High' },
]

/** The card's activity, in the words of the summaries it records, cut to the right-pane budget. */
const ACTIVITY: Array<[string, string, number]> = [
  ['api', 'Created WEB-142', BEATS.created + 150],
  ['pr', '#318 draft, In Progress', BEATS.draft + 400],
  ['pr', '#318 ready, In Review', BEATS.ready + 400],
  ['pr', '#318 merged, Done', BEATS.merge + 400],
]

export const cardActivity: TimedLine[] = ACTIVITY.map(([kind, text, delay]) => {
  const line = timed(`<span class="activity-kind">${kind}</span><span class="activity-text">${escapeHtml(text)}</span>`, delay, 'activity-line')
  return { ...line, text: `${kind} ${text}` }
})

/** The cycle's progress bar and its milestone, as completed points move. */
export const cycleDone = states([['31 of 40 points', 0], ['34 of 40 points', BEATS.merge + 250]])
export const cycleMilestone = states([['Milestone on GitHub', 0], ['Milestone synced', BEATS.synced]])

/** The bar's width before and after the merge, and when it moves, as the inline style the CSS reads. */
export const cycleBarStyle = `--from:${Math.round((31 / CYCLE_POINTS) * 100)}%;--to:${Math.round((34 / CYCLE_POINTS) * 100)}%;--in:${BEATS.merge + 250}ms`

/** Phone: My issues in a phone browser, on the same clock. */
export const phoneIssues = [
  {
    key: 'WEB-142',
    title: 'Checkout times out',
    status: statusStates([['Todo', BEATS.created], ['In Progress', BEATS.draft + 250], ['In Review', BEATS.ready + 250], ['Done', BEATS.merge + 250]]),
  },
  {
    key: 'WEB-139',
    title: 'Retry failed webhooks',
    status: statusStates([['In Review', 0]]),
  },
  {
    key: 'WEB-131',
    title: 'Saved views for triage',
    status: statusStates([['In Progress', 0]]),
  },
]

export const phoneInbox: TimedLine[] = [
  timed('PR #318 merged', BEATS.merge + 450, 'phone-inbox-title'),
  timed('Moved WEB-142 to Done', BEATS.merge + 700, 'phone-inbox-body'),
]

/** When the inbox card slides in, as the inline style the CSS reads. */
export const phoneInboxStyle = `--in:${BEATS.merge + 450}ms`

/** The command under the hero CTAs: the real repository, from the self-hosting page. */
export const heroSnippet = 'git clone https://github.com/hqorgs/projectshq'
export const heroSnippetHtml = highlightCli(heroSnippet)

/** Where ProjectsHQ runs today. */
export const platforms = [
  { icon: 'i-hugeicons-globe-02', label: 'Web' },
  { icon: 'i-hugeicons-apple', label: 'Mac app, release candidate' },
  { icon: 'i-hugeicons-smart-phone-01', label: 'Phone browsers' },
  { icon: 'i-hugeicons-github', label: 'GitHub Issues and pull requests' },
  { icon: 'i-hugeicons-api', label: 'JSON API and webhooks' },
]

// Band: the workflow explorer

function rows(list: Array<[RowLine, number]>): TimedLine[] {
  return list.map(([line, delay]) => timed(highlightRow(line), delay, `row row--${line.tone}`))
}

const row = (lead: string, target: string, result: string, tail: string, tone: RowLine['tone']): RowLine => ({ lead, target, result, tail, tone })

/** Line-by-line code for the tab that is a script, not a list. */
function code(list: Array<['cli' | 'cont' | 'json' | 'ts', string]>): TimedLine[] {
  return list.map(([lang, line], index) => {
    const html = lang === 'cli' ? highlightPrompt(line) : lang === 'cont' ? highlightCli(line) : lang === 'json' ? highlightJson(line) : highlightTs(line)
    return timed(html, 120 + index * 140, `code code--${lang}`)
  })
}

export interface ExplorerTab {
  id: string
  label: string
  icon: string
  title: string
  lead: string
  points: string[]
  panelTitle: string
  /** A script scrolls sideways on a narrow screen; a list keeps its columns. */
  scroll: boolean
  lines: TimedLine[]
  href: string
}

export const explorerTabs: ExplorerTab[] = [
  {
    id: 'issues',
    label: 'Issues',
    icon: 'i-hugeicons-kanban',
    title: 'Every issue has a key and a place.',
    lead: 'Boards, lists and saved views over the same issues. New reports wait in triage until someone accepts them.',
    points: ['Keys like WEB-142, per project', 'Accept, decline, merge or snooze in triage', 'One key for every common change'],
    panelTitle: 'Web, all issues',
    scroll: false,
    lines: rows([
      [row('WEB-142', 'Checkout times out', 'Todo', 'High', 'muted'), 120],
      [row('WEB-139', 'Retry failed webhooks', 'In Review', 'Med', 'warn'), 260],
      [row('WEB-131', 'Saved views for triage', 'In Progress', 'Med', 'info'), 400],
      [row('WEB-127', 'Export as Markdown', 'Done', 'Low', 'ok'), 540],
      [row('TRIAGE', 'Crash on empty cart', 'New', '', 'accent'), 680],
    ]),
    href: '/features/boards',
  },
  {
    id: 'cycles',
    label: 'Cycles',
    icon: 'i-hugeicons-refresh',
    title: 'Know on Wednesday how Friday goes.',
    lead: 'Plan a cycle from the backlog, start it, and chart completed points against the pace you need.',
    points: ['One active cycle per project', 'Burndown and velocity from what shipped', 'Unfinished work goes where you choose'],
    panelTitle: 'Web, cycles',
    scroll: false,
    lines: rows([
      [row('ACTIVE', 'Cycle 14, ends Friday', '34 of 40', 'pts', 'info'), 120],
      [row('PACE', 'Burndown against ideal', 'on track', '', 'ok'), 260],
      [row('PLANNED', 'Cycle 15, 9 issues', '36 pts', '', 'muted'), 400],
      [row('VELOCITY', 'Last three cycles', '33 avg', 'pts', 'muted'), 540],
      [row('CLOSE', '2 open issues', 'to Cycle 15', '', 'accent'), 680],
    ]),
    href: '/features/cycles',
  },
  {
    id: 'roadmap',
    label: 'Roadmap',
    icon: 'i-hugeicons-calendar-03',
    title: 'A timeline drawn from the real issues.',
    lead: 'Cycles and dated issues on one timeline, a lane per project. Move a due date on the board and the bar moves.',
    points: ['Fit, month, quarter or year', 'A lane for each project', 'No slide deck to keep in step'],
    panelTitle: 'Roadmap, this quarter',
    scroll: false,
    lines: rows([
      [row('WEB', 'Cycle 14', 'Dec 15', 'Dec 26', 'info'), 120],
      [row('WEB', 'Cycle 15', 'Dec 29', 'Jan 9', 'muted'), 260],
      [row('API', 'Webhook retries', 'due', 'Jan 6', 'warn'), 400],
      [row('MAC', '1.0 release', 'due', 'Jan 20', 'accent'), 540],
    ]),
    href: '/features/roadmap',
  },
  {
    id: 'github',
    label: 'GitHub sync',
    icon: 'i-hugeicons-github',
    title: 'The board moves when the code does.',
    lead: 'Issues, comments, labels and assignees stay matched both ways. Put the key in a branch and the pull request moves the card.',
    points: ['Draft to In Progress, ready to In Review', 'Merged to Done, abandoned stays put', 'A card goes public only when you post it'],
    panelTitle: 'GitHub, last hour',
    scroll: false,
    lines: rows([
      [row('ISSUE', '#512 opened on GitHub', 'triage', '', 'accent'), 120],
      [row('PR', '#318 draft, WEB-142', 'In Progress', '', 'info'), 260],
      [row('PR', '#318 ready for review', 'In Review', '', 'warn'), 400],
      [row('MERGE', '#318 into main', 'Done', '', 'ok'), 540],
      [row('CLOSE', '#498 closed on GitHub', 'Done', '', 'ok'), 680],
    ]),
    href: '/features/github-sync',
  },
  {
    id: 'api',
    label: 'API and agents',
    icon: 'i-hugeicons-api',
    title: 'Anything you can click, a script can do.',
    lead: 'The dashboard and the Mac app use the same JSON API you get. Give an agent a token and it files and moves work like you do.',
    points: ['Personal tokens, 1 to 365 days', 'Signed webhooks with a delivery log', 'Deploys reported from CI'],
    panelTitle: 'Create an issue',
    scroll: true,
    lines: code([
      ['cli', 'curl https://projectshq.org/api/boards/1/cards \\'],
      ['cont', '  -H "Authorization: Bearer $PROJECTSHQ_TOKEN" \\'],
      ['cont', '  -H "Content-Type: application/json" \\'],
      ['cont', '  -d \'{'],
      ['json', '    "title": "Checkout times out on slow networks",'],
      ['json', '    "priority": "high",'],
      ['json', '    "card_type": "bug"'],
      ['json', '  }\''],
    ]),
    href: '/features/api-and-webhooks',
  },
]

// Band: where it runs

export const platformTargets = [
  { icon: 'i-hugeicons-globe-02', title: 'Web', status: 'Available', text: 'The whole product in any modern browser, with the same keyboard shortcuts.', href: '/features/boards' },
  { icon: 'i-hugeicons-apple', title: 'macOS', status: 'Release candidate', text: 'A native Mac app with a menu bar and a capture hotkey, for Apple silicon.', href: '/features/mac-app' },
  { icon: 'i-hugeicons-smart-phone-01', title: 'Phones', status: 'In the browser', text: 'Check your issues and inbox from a phone browser. There is no iOS app yet.', href: '/features/inbox' },
  { icon: 'i-hugeicons-api', title: 'API and agents', status: 'Available', text: 'JSON over HTTPS with personal tokens, plus signed webhooks back to you.', href: '/features/api-and-webhooks' },
]

// Band: the six-step agent workflow

export interface WorkflowStep {
  id: string
  /** Two-digit position, shown beside the title. */
  num: string
  title: string
  text: string
  command: string
  paneTitle: string
  output: TimedLine[]
}

const WORKFLOW: Array<Omit<WorkflowStep, 'num'>> = [
  {
    id: 'token',
    title: 'Give the agent a token',
    text: 'Create a personal access token on your profile, name it after the agent, and choose how long it lasts.',
    command: highlightCli('-H "Authorization: Bearer $PROJECTSHQ_TOKEN"'),
    paneTitle: 'Profile, tokens',
    output: rows([
      [row('TOKEN', 'release-agent', 'created', '90 days', 'ok'), 120],
      [row('ACCESS', 'Whatever you can do', 'same', '', 'info'), 420],
      [row('REVOKE', 'Any time, from profile', 'ready', '', 'muted'), 720],
    ]),
  },
  {
    id: 'file',
    title: 'File the issue',
    text: 'One request with a title, a priority and a type. The answer carries the new key.',
    command: highlightCli('curl -X POST $PHQ/boards/1/cards --json \'{...}\''),
    paneTitle: 'POST /api/boards/1/cards',
    output: rows([
      [row('201', 'Checkout times out', 'WEB-142', '', 'ok'), 120],
      [row('COLUMN', 'First column, Todo', 'set', '', 'muted'), 420],
      [row('GITHUB', 'Kept private until posted', 'local', '', 'info'), 720],
    ]),
  },
  {
    id: 'plan',
    title: 'Put it in the cycle',
    text: 'Send a cycle and an estimate with the issue, and the scope of the cycle grows by those points.',
    command: highlightJson('"sprint_id": 14, "story_points": 3'),
    paneTitle: 'Cycle 14',
    output: rows([
      [row('SCOPE', '37 to 40 points', 'planned', '', 'info'), 120],
      [row('ACTIVE', 'One cycle per project', 'ok', '', 'ok'), 420],
      [row('BURNDOWN', 'Scope line on the chart', 'updated', '', 'muted'), 720],
    ]),
  },
  {
    id: 'branch',
    title: 'Branch with the key',
    text: 'Name the branch after the issue. The key can also go in the pull request title or description.',
    command: highlightPrompt('git switch -c web-142-checkout-timeout'),
    paneTitle: 'Matching',
    output: rows([
      [row('BRANCH', 'web-142-checkout-timeout', 'WEB-142', '', 'info'), 120],
      [row('TITLE', 'WEB-142 Fix checkout', 'WEB-142', '', 'info'), 420],
      [row('UNMATCHED', 'No key, no change', 'skipped', '', 'muted'), 720],
    ]),
  },
  {
    id: 'review',
    title: 'Open the pull request',
    text: 'A draft moves the card to In Progress. Marking it ready moves it to In Review, and a merge finishes it.',
    command: highlightPrompt('gh pr create --draft --fill'),
    paneTitle: 'WEB-142',
    output: rows([
      [row('DRAFT', '#318 opened', 'In Progress', '', 'info'), 120],
      [row('READY', '#318 ready for review', 'In Review', '', 'warn'), 420],
      [row('MERGED', '#318 into main', 'Done', '', 'ok'), 720],
    ]),
  },
  {
    id: 'deploy',
    title: 'Report the deploy',
    text: 'CI sends the environment, status and commit with a project write key. Keys in the branch link the issue to the release.',
    command: highlightCli('curl $PHQ/v1/integrations/deployments --json \'{...}\''),
    paneTitle: 'Deployments',
    output: rows([
      [row('DEPLOY', 'production, 4f1c2ab', 'live', '', 'ok'), 120],
      [row('LINKED', 'WEB-142 from the branch', 'shipped', '', 'info'), 420],
      [row('RETRY', 'Same commit sent again', 'kept once', '', 'muted'), 720],
    ]),
  },
]

export const workflowSteps: WorkflowStep[] = WORKFLOW.map((step, index) => ({ ...step, num: String(index + 1).padStart(2, '0') }))

// Band: pillars

export const pillars = [
  { icon: 'i-hugeicons-kanban', title: 'Boards', text: 'Columns that match how your team works.', href: '/features/boards' },
  { icon: 'i-hugeicons-inbox', title: 'Triage', text: 'Accept, decline, merge or snooze new reports.', href: '/features/triage' },
  { icon: 'i-hugeicons-refresh', title: 'Cycles', text: 'Sprints with burndown and carryover.', href: '/features/cycles' },
  { icon: 'i-hugeicons-calendar-03', title: 'Roadmap', text: 'A timeline built from dated issues.', href: '/features/roadmap' },
  { icon: 'i-hugeicons-github', title: 'Two-way sync', text: 'Issues, comments, labels and assignees.', href: '/features/github-sync' },
  { icon: 'i-hugeicons-git-pull-request', title: 'Pull requests', text: 'Cards follow the branch to Done.', href: '/features/pull-requests' },
  { icon: 'i-hugeicons-keyboard', title: 'Keyboard first', text: 'One key for every common change.', href: '/features/keyboard' },
  { icon: 'i-hugeicons-database-01', title: 'Self-hosted', text: 'Bun and one SQLite file to back up.', href: '/features/self-hosting' },
]

// Band: FAQ (also the FAQPage structured data)

export const faqs = [
  { q: 'What does ProjectsHQ cost?', a: 'Nothing. There is one free plan with every feature. Other HQ apps have paid plans, and ProjectsHQ stays free next to them.' },
  { q: 'Do I need GitHub to use it?', a: 'No. Boards, cycles, triage and the roadmap work without it. Connect GitHub when you want issues and pull requests to update the board.' },
  { q: 'Will my private planning show up on GitHub?', a: 'Only if you publish it. A card becomes a GitHub issue when you choose to post it, and cards you never post stay in your workspace.' },
  { q: 'Can I move my issues from another tool?', a: 'Yes. Import a CSV or JSON file of up to 250 issues at a time, with a preview before anything is saved. Names used by Jira and Linear exports are recognized.' },
  { q: 'Can I run it on my own server?', a: 'Yes. You need Bun and a disk. The database is a single SQLite file, and the source is public on GitHub.' },
]
