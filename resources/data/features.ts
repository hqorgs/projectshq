/**
 * Every feature the site describes. The header menu, the footer, /features,
 * /features/{slug}, the use case pages and the sitemap all read this list, so
 * adding an entry here is all a new feature page needs.
 */
export type ProductScreen = 'board' | 'cycles' | 'drawer' | 'github' | 'inbox' | 'list' | 'mine' | 'overview' | 'roadmap' | 'search' | 'shortcuts' | 'team' | 'triage'

export interface FeatureSection {
  title: string
  body: string
}

export interface FeatureExample {
  title: string
  language: string
  code: string
}

export interface Feature {
  slug: string
  name: string
  icon: string
  /** One line under the name in menus and lists. */
  short: string
  headline: string
  summary: string
  /** The real screen shown at the top of the page. */
  screen?: ProductScreen
  sections: FeatureSection[]
  /** Exact limits and behavior, as term and value. */
  facts: Array<{ term: string, value: string }>
  example?: FeatureExample
  related: string[]
}

export interface FeatureFamily {
  id: string
  title: string
  icon: string
  summary: string
  features: Feature[]
}

export const featureFamilies: FeatureFamily[] = [
  {
    id: 'track',
    title: 'Track work',
    icon: 'i-hugeicons-kanban',
    summary: 'Capture an issue, find it again and move it along.',
    features: [
      {
        slug: 'boards',
        name: 'Boards',
        icon: 'i-hugeicons-kanban',
        short: 'Columns, swimlanes and WIP limits',
        headline: 'A board that shows where work is stuck',
        summary: 'Drag issues between columns, cap how much is in progress and split the board by person or priority.',
        screen: 'board',
        sections: [
          { title: 'Columns that know what they mean', body: 'Each column has a state: backlog, started, completed or canceled. Moving a card into a completed column records when it was finished, and that date feeds your burndown and cycle time.' },
          { title: 'WIP limits you can see', body: 'Give a column a limit and its header shows the count against it. The team can see that review is full before someone opens another pull request.' },
          { title: 'Swimlanes when a column gets long', body: 'Split the same board into rows by assignee or by priority. Dragging a card across rows changes the field as well as the column.' },
          { title: 'Built for boards with thousands of cards', body: 'The board draws the cards you can see first and fills in the rest afterwards, so a project with years of history still opens on the work in front of you.' },
        ],
        facts: [
          { term: 'Grouping', value: 'None, assignee or priority' },
          { term: 'WIP limits', value: 'Optional, per column' },
          { term: 'Bulk edits', value: 'Up to 100 issues per request; the app splits larger selections' },
          { term: 'Conflicts', value: 'Every edit carries a revision, so two people cannot silently overwrite each other' },
        ],
        related: ['lists-and-views', 'cycles', 'keyboard'],
      },
      {
        slug: 'lists-and-views',
        name: 'Lists and saved views',
        icon: 'i-hugeicons-list-view',
        short: 'Dense rows, filters and shared views',
        headline: 'Dense lists for people who scan',
        summary: 'See a whole project as grouped rows, filter it down to what matters, then save that view for yourself or the team.',
        screen: 'list',
        sections: [
          { title: 'One line per issue', body: 'Key, title, labels, assignee, points and due date sit on a single row, grouped by status. Edit any of them in place without opening the issue.' },
          { title: 'Filters that stack', body: 'Combine assignee, priority, label, type, status, cycle, due date and source. Each active filter shows as a chip you can remove on its own.' },
          { title: 'Save a view once', body: 'Keep a filter you use every morning as a personal view, or share it so the whole team opens the same list in standup.' },
        ],
        facts: [
          { term: 'View scope', value: 'Personal or shared with the workspace' },
          { term: 'Selection', value: 'Pick rows with a checkbox and edit them together' },
          { term: 'Archived issues', value: 'Kept separately and restorable' },
        ],
        related: ['boards', 'keyboard', 'triage'],
      },
      {
        slug: 'triage',
        name: 'Triage',
        icon: 'i-hugeicons-filter',
        short: 'Accept, decline, merge or snooze',
        headline: 'Decide on new issues before they reach the board',
        summary: 'New reports wait in one queue. Accept, decline, mark as duplicate or snooze each one, and the board only holds work you have agreed to.',
        screen: 'triage',
        sections: [
          { title: 'Four answers, one queue', body: 'Accept an issue into a column, decline it, link it to the issue it duplicates, or snooze it. Every decision lands in the issue history with your name on it.' },
          { title: 'Snooze until you can answer', body: 'Set a date and the issue leaves the queue until then. If you do not pick one, it comes back the next day.' },
          { title: 'GitHub reports land here too', body: 'Issues opened in a synced repository arrive with their labels and author, so maintainers triage in one place instead of one tab per repository.' },
        ],
        facts: [
          { term: 'Actions', value: 'Accept, decline, duplicate, snooze' },
          { term: 'Default snooze', value: '24 hours' },
          { term: 'Duplicates', value: 'Linked to the original with a relation' },
        ],
        related: ['github-sync', 'inbox', 'issue-details'],
      },
      {
        slug: 'issue-details',
        name: 'Issue details',
        icon: 'i-hugeicons-task-01',
        short: 'Sub-issues, relations and checklists',
        headline: 'Everything about an issue, next to the board',
        summary: 'Open an issue in a side panel to read the discussion, split it up and see what is blocking it.',
        screen: 'drawer',
        sections: [
          { title: 'Split big work', body: 'Add sub-issues for parts that need their own owner, and a checklist for steps that do not.' },
          { title: 'Say what blocks what', body: 'Link issues as blocks, blocked by, relates to or duplicate of. Two issues cannot block each other.' },
          { title: 'Talk where the work is', body: 'Comment, react and mention people. If the issue is linked to GitHub, comments travel both ways.' },
          { title: 'Start from a template', body: 'Save a title prefix, description, labels and priority for the issues you write again and again, such as bug reports and release checklists.' },
        ],
        facts: [
          { term: 'Relations', value: 'Blocks, blocked by, relates to, duplicate of' },
          { term: 'Issue keys', value: 'A prefix per project, such as WEB-42' },
          { term: 'History', value: 'Every change is logged with who made it and when' },
        ],
        related: ['boards', 'github-sync', 'triage'],
      },
      {
        slug: 'keyboard',
        name: 'Keyboard and search',
        icon: 'i-hugeicons-keyboard',
        short: 'Command menu and single-key edits',
        headline: 'Move through a backlog without the mouse',
        summary: 'Open the command menu for anything, step through issues with J and K, and change a field with one key.',
        screen: 'search',
        sections: [
          { title: 'One menu for everything', body: 'Press Command K to jump to an issue, switch project, change the view or run a sync. It searches titles, descriptions and issue keys across the workspace.' },
          { title: 'Single keys for single changes', body: 'P for priority, S for status, A for assignee, L for labels, D for due date and E for estimate. They work on the focused issue or on everything you have selected.' },
          { title: 'Straight from issue to branch', body: 'Copy an issue key, its link or a ready-made branch name with a shortcut. Use that branch and the pull request finds its way back to the issue.' },
        ],
        facts: [
          { term: 'Create an issue', value: 'C' },
          { term: 'Go to board, list or roadmap', value: 'G then B, L or R' },
          { term: 'Copy key, link or branch', value: '⌘ .   ⌘ ⇧ L   ⌘ ⇧ .' },
          { term: 'Show every shortcut', value: '?' },
        ],
        related: ['lists-and-views', 'mac-app', 'pull-requests'],
      },
    ],
  },
  {
    id: 'plan',
    title: 'Plan and follow',
    icon: 'i-hugeicons-calendar-03',
    summary: 'Commit to an amount of work and see how it is going.',
    features: [
      {
        slug: 'cycles',
        name: 'Cycles',
        icon: 'i-hugeicons-refresh',
        short: 'Time-boxed sprints with carryover',
        headline: 'Sprints that close themselves properly',
        summary: 'Plan a cycle, start it, and choose where unfinished work goes when it ends.',
        screen: 'cycles',
        sections: [
          { title: 'Plan from the backlog', body: 'Pull issues into a planned cycle and watch the points add up before you commit. One cycle is active per project, so there is no doubt about what counts.' },
          { title: 'Unfinished work has somewhere to go', body: 'When you complete a cycle, send open issues to the next planned one or back to the backlog. Finished work stays with the cycle it shipped in.' },
          { title: 'Matched to a GitHub milestone', body: 'Push a cycle to GitHub and its dates and issues become a milestone, for people who live in the repository.' },
        ],
        facts: [
          { term: 'Active cycles', value: 'One per project' },
          { term: 'Estimates', value: 'Story points' },
          { term: 'Carryover', value: 'To a planned cycle or the backlog' },
        ],
        related: ['insights', 'boards', 'roadmap'],
      },
      {
        slug: 'insights',
        name: 'Burndown and insights',
        icon: 'i-hugeicons-chart-line-data-01',
        short: 'Burndown, velocity and cycle time',
        headline: 'See a sprint going wrong while you can still act',
        summary: 'Progress for the current cycle, velocity across past ones, and a workspace overview of what is open, late or unowned.',
        screen: 'overview',
        sections: [
          { title: 'Burndown and scope', body: 'The chart sets completed points against an ideal pace, day by day, with the current scope next to it. A flat line on day four is hard to miss.' },
          { title: 'Velocity from what shipped', body: 'Completed points per cycle give you a number to plan the next one with. Canceled work is left out.' },
          { title: 'A workspace overview', body: 'Open, overdue and unassigned issues, urgent work, created against completed, and the median time from created to done over the last 30 days.' },
        ],
        facts: [
          { term: 'Cycle time', value: 'Median, over the last 30 days' },
          { term: 'Overview windows', value: '7 and 30 days' },
          { term: 'Data source', value: 'Your own issues, calculated live' },
        ],
        related: ['cycles', 'team-workload', 'roadmap'],
      },
      {
        slug: 'roadmap',
        name: 'Roadmap',
        icon: 'i-hugeicons-calendar-03',
        short: 'Timeline by month, quarter or year',
        headline: 'A timeline drawn from the real issues',
        summary: 'Cycles and dated issues on one timeline, so the plan you present is the plan people are working from.',
        screen: 'roadmap',
        sections: [
          { title: 'Zoom to the conversation', body: 'Fit everything on one screen, or look at a month, a quarter or a year. Each project gets its own lane.' },
          { title: 'No second document', body: 'Change a due date on the board and the bar moves. There is no slide deck to update the night before the review.' },
        ],
        facts: [
          { term: 'Zoom levels', value: 'Fit, month, quarter, year' },
          { term: 'Shown', value: 'Cycles and issues with dates' },
        ],
        related: ['cycles', 'insights', 'boards'],
      },
      {
        slug: 'team-workload',
        name: 'Team workload',
        icon: 'i-hugeicons-user-group',
        short: 'Who has what, with roles and invites',
        headline: 'Find out who is overloaded before they tell you',
        summary: 'See open work per person, invite people by email and give each member a board of their own.',
        screen: 'team',
        sections: [
          { title: 'Work by person', body: 'Each member shows with the issues they own. Open one to see the list and move something to a person with room.' },
          { title: 'Boards for people', body: 'Give a member their own board for work that does not belong to a project. It stays under Team, away from the project list.' },
          { title: 'Private by default', body: 'Joining a team does not expose your personal workspace. A board only moves to a team when an owner or admin transfers it.' },
        ],
        facts: [
          { term: 'Roles', value: 'Owner, admin and member' },
          { term: 'Invitations', value: 'Tied to an email address, valid for 7 days' },
          { term: 'Teams', value: 'Belong to several and switch between them' },
        ],
        related: ['inbox', 'insights', 'cycles'],
      },
      {
        slug: 'inbox',
        name: 'Inbox and My issues',
        icon: 'i-hugeicons-inbox',
        short: 'Assignments and mentions, live',
        headline: 'Only the changes that involve you',
        summary: 'Assignments, mentions and replies arrive in one inbox as they happen. My issues lists everything you own across projects.',
        screen: 'inbox',
        sections: [
          { title: 'Live, without a refresh', body: 'Changes stream to every open window. If the connection drops, the app reconnects and catches up on what it missed.' },
          { title: 'Clear it like email', body: 'Mark as read, snooze or archive. Read state is yours alone, so clearing your inbox never hides anything from a teammate.' },
          { title: 'Start the day in My issues', body: 'Every issue assigned to you, from every project in the workspace, in one list.' },
        ],
        facts: [
          { term: 'Actions', value: 'Read, snooze, archive, mark all read' },
          { term: 'Open My issues', value: 'G then M' },
          { term: 'Open the inbox', value: 'G then I' },
        ],
        related: ['team-workload', 'triage', 'keyboard'],
      },
    ],
  },
  {
    id: 'github',
    title: 'Work with GitHub',
    icon: 'i-hugeicons-github',
    summary: 'Keep the repository and the plan telling the same story.',
    features: [
      {
        slug: 'github-sync',
        name: 'Two-way GitHub sync',
        icon: 'i-hugeicons-github',
        short: 'Issues, comments, labels, assignees',
        headline: 'GitHub Issues and your board, kept in step',
        summary: 'Connect once, choose repositories, and issues, comments, labels and assignees stay matched in both directions.',
        screen: 'github',
        sections: [
          { title: 'Pick the repositories', body: 'ProjectsHQ lists the personal and organization repositories your token can see. Turn on the ones you want and map each to a project.' },
          { title: 'Changes travel both ways', body: 'Move a card to Done and the issue closes. Close the issue on GitHub and the card moves. Comments, labels and assignees follow the same path.' },
          { title: 'Your local plan is safe', body: 'Priority, type and column choices that GitHub does not know about are kept when a sync runs. A push that fails leaves your edit in place.' },
          { title: 'You choose what goes public', body: 'A new card stays in ProjectsHQ until you publish it as an issue. Nothing internal appears in a public repository by accident.' },
        ],
        facts: [
          { term: 'Synced', value: 'Issues, state, comments, labels, assignees, milestones' },
          { term: 'Schedule', value: 'Every 1 to 1,440 minutes, plus webhooks' },
          { term: 'Repositories', value: 'Several per workspace, personal and organization' },
          { term: 'Token storage', value: 'Encrypted in your database' },
        ],
        related: ['pull-requests', 'triage', 'deployments'],
      },
      {
        slug: 'pull-requests',
        name: 'Pull requests',
        icon: 'i-hugeicons-git-pull-request',
        short: 'Cards that move when code does',
        headline: 'Stop updating the board after every merge',
        summary: 'Mention an issue key in a branch, title or description and the card follows the pull request to Done.',
        screen: 'board',
        sections: [
          { title: 'The card follows the code', body: 'A draft moves its card to In Progress. Marking it ready moves the card to In Review. Merging completes it.' },
          { title: 'Closing without merging changes nothing', body: 'If a pull request is abandoned, the card stays where it is. The work still needs doing.' },
          { title: 'Reviews and checks on the card', body: 'Approvals, requested changes and check results show as badges, so you can spot what is ready to merge from the board.' },
        ],
        facts: [
          { term: 'Matched by', value: 'Issue key in the branch, title or description' },
          { term: 'Draft', value: 'Moves to the in-progress column' },
          { term: 'Ready for review', value: 'Moves to the review column' },
          { term: 'Merged', value: 'Moves to the completed column' },
        ],
        example: { title: 'Name the branch after the issue', language: 'Shell', code: 'git switch -c web-42-faster-checkout\ngit push -u origin web-42-faster-checkout\ngh pr create --draft --title "WEB-42 Faster checkout"' },
        related: ['github-sync', 'deployments', 'keyboard'],
      },
      {
        slug: 'deployments',
        name: 'Deployments',
        icon: 'i-hugeicons-rocket-01',
        short: 'See which release carried an issue',
        headline: 'Know whether the fix is live',
        summary: 'Report a deployment from CI and ProjectsHQ links it to the issues named in the branch or commit message.',
        sections: [
          { title: 'One request from CI', body: 'Send the environment, status and commit after a deploy. Issue keys in the branch name or commit message are matched to active issues in the workspace.' },
          { title: 'Safe to retry', body: 'Send an idempotency key, a delivery ID or the commit SHA. A retried job reuses the same event and never records it twice.' },
          { title: 'Preview links on the issue', body: 'Include a preview URL and reviewers can open the running branch from the issue.' },
        ],
        facts: [
          { term: 'Authentication', value: 'A write key per project, revocable by an admin' },
          { term: 'Preview URLs', value: 'HTTPS only' },
          { term: 'Matching', value: 'Issue keys in the branch or commit message' },
        ],
        example: { title: 'Report a deployment', language: 'Shell', code: 'curl https://projectshq.org/api/v1/integrations/deployments \\\n  -H "Authorization: Bearer $PROJECTSHQ_WRITE_KEY" \\\n  -H "Content-Type: application/json" \\\n  -d \'{\n    "projectSlug": "website",\n    "environment": "production",\n    "status": "live",\n    "branch": "web-42-faster-checkout",\n    "commitSha": "4f1c2ab"\n  }\'' },
        related: ['pull-requests', 'api-and-webhooks', 'github-sync'],
      },
    ],
  },
  {
    id: 'platform',
    title: 'Make it yours',
    icon: 'i-hugeicons-source-code',
    summary: 'Script it, export it or run it on your own server.',
    features: [
      {
        slug: 'api-and-webhooks',
        name: 'API and webhooks',
        icon: 'i-hugeicons-api',
        short: 'Tokens, JSON and signed events',
        headline: 'Automate anything you can click',
        summary: 'The dashboard and the Mac app use the same JSON API you get. Webhooks tell your own services when something changes.',
        sections: [
          { title: 'Tokens that expire', body: 'Create a personal access token with a name and a lifetime of up to a year, and revoke it from your profile. A token can do what you can do, so treat it like a password.' },
          { title: 'Signed webhooks', body: 'Each delivery carries an HMAC-SHA256 signature of the exact body, so your endpoint can prove where it came from. Requests to private network addresses are blocked.' },
          { title: 'A delivery log', body: 'See what was sent, when and how your server answered. Send a test event before you rely on it.' },
        ],
        facts: [
          { term: 'Token lifetime', value: '1 to 365 days, 90 by default' },
          { term: 'Webhook timeout', value: '5 seconds' },
          { term: 'Signature header', value: 'X-ProjectsHQ-Signature' },
        ],
        example: { title: 'Create an issue', language: 'Shell', code: 'curl https://projectshq.org/api/boards/1/cards \\\n  -H "Authorization: Bearer $PROJECTSHQ_TOKEN" \\\n  -H "Content-Type: application/json" \\\n  -d \'{\n    "title": "Checkout times out on slow networks",\n    "priority": "high",\n    "card_type": "bug"\n  }\'' },
        related: ['deployments', 'import-export', 'self-hosting'],
      },
      {
        slug: 'import-export',
        name: 'Import and export',
        icon: 'i-hugeicons-file-import',
        short: 'CSV and JSON in, plus Markdown out',
        headline: 'Bring your issues in, and take them out again',
        summary: 'Import a CSV or JSON file with a preview, and export any project as CSV, JSON or Markdown whenever you like.',
        sections: [
          { title: 'Look before you import', body: 'The preview shows what will be created before anything is saved, and tells you how many rows it skipped because they had no title.' },
          { title: 'Statuses find their columns', body: 'A status that matches a column name lands in that column. Name your columns first and a file from another tool drops into place.' },
          { title: 'Leave whenever you want', body: 'Exports include keys, status, priority, assignee, cycle, points, due date and labels. The Markdown version pastes well into a document or a release note.' },
        ],
        facts: [
          { term: 'Import', value: 'CSV or JSON, up to 250 issues per file' },
          { term: 'Export', value: 'CSV, JSON or Markdown' },
          { term: 'Exported issues', value: 'Every issue in the project that is not archived' },
        ],
        related: ['api-and-webhooks', 'self-hosting', 'lists-and-views'],
      },
      {
        slug: 'mac-app',
        name: 'Mac app',
        icon: 'i-hugeicons-laptop',
        short: 'Native, with a menu bar and hotkey',
        headline: 'A real Mac app, drawn with native controls',
        summary: 'ProjectsHQ for macOS is built from AppKit views, so it opens quickly, follows your system appearance and sits in the menu bar.',
        sections: [
          { title: 'Capture from anywhere', body: 'Press Shift Command Space in any app to bring ProjectsHQ forward and write the issue down before you lose the thought.' },
          { title: 'Same data, same keys', body: 'Boards, lists, cycles, the roadmap, triage and the inbox work the way they do in the browser, with the same shortcuts.' },
          { title: 'Connect it to any server', body: 'Sign in to projectshq.org or to an installation you host yourself.' },
        ],
        facts: [
          { term: 'Status', value: 'Release candidate 1.0.0-rc.5' },
          { term: 'Processor', value: 'Apple silicon' },
          { term: 'Download', value: 'GitHub releases, with checksums' },
        ],
        related: ['keyboard', 'inbox', 'self-hosting'],
      },
      {
        slug: 'self-hosting',
        name: 'Self-hosting',
        icon: 'i-hugeicons-server-stack-01',
        short: 'One server and one SQLite file',
        headline: 'Run it on your own server, with one file to back up',
        summary: 'ProjectsHQ runs on Bun with a SQLite database. There is no separate database server or cache to operate.',
        sections: [
          { title: 'A short list of parts', body: 'A web and API process, a scheduler for GitHub sync, and a SQLite file. That is the whole installation.' },
          { title: 'Backups you understand', body: 'Copy the database and keep the encryption key somewhere safe. Together they are everything you need to restore.' },
          { title: 'Read the code first', body: 'The source is public on GitHub, along with the upgrade notes and the full test suite.' },
        ],
        facts: [
          { term: 'Requires', value: 'Bun 1.4.4 and SQLite 3.47.2 or newer' },
          { term: 'Database', value: 'SQLite' },
          { term: 'Built with', value: 'Stacks, a TypeScript framework' },
        ],
        example: { title: 'Start an installation', language: 'Shell', code: 'git clone https://github.com/hqorgs/projectshq\ncd projectshq\nbun install --frozen-lockfile\ncp -n .env.example .env\n./buddy key:generate\n./buddy migrate --no-generate\n./buddy dev' },
        related: ['import-export', 'api-and-webhooks', 'mac-app'],
      },
    ],
  },
]

export const features: Feature[] = featureFamilies.flatMap(family => family.features)

export function findFeature(slug: string): { feature: Feature, family: FeatureFamily } | null {
  for (const family of featureFamilies) {
    const feature = family.features.find(item => item.slug === slug)
    if (feature)
      return { feature, family }
  }
  return null
}

/** The features for these slugs, in the order given. */
export function featuresBySlug(slugs: string[]): Feature[] {
  return slugs.map(slug => features.find(item => item.slug === slug)).filter((item): item is Feature => Boolean(item))
}
