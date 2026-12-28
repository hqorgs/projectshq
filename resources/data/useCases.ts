/** The use case pages (/use-cases/{slug}), the header menu and the sitemap read this list. */
import type { ProductScreen } from './features'

export interface UseCase {
  slug: string
  name: string
  icon: string
  short: string
  headline: string
  summary: string
  screen: ProductScreen
  /** The situation this page is about, in the reader's words. */
  problem: { title: string, body: string }
  /** How the work goes, in order. */
  flow: Array<{ title: string, body: string, feature: string }>
  /** A board to start from. */
  setup: { intro: string, columns: Array<{ name: string, purpose: string }> }
  /** Who should pick something else. */
  notFor: string
  features: string[]
}

export interface UseCaseGroup {
  id: string
  title: string
  useCases: UseCase[]
}

export const useCaseGroups: UseCaseGroup[] = [
  {
    id: 'team',
    title: 'By team',
    useCases: [
      {
        slug: 'engineering-teams',
        name: 'Engineering teams',
        icon: 'i-hugeicons-source-code',
        short: 'Plan, build and review in one place',
        headline: 'A plan your engineers do not have to update',
        summary: 'Pull requests move the cards and cycles hold the commitment, so nobody spends Friday tidying a board.',
        screen: 'board',
        problem: { title: 'The board is always a day behind', body: 'Code is merged on GitHub while the ticket still says In Progress. Someone chases updates before standup, and the burndown describes last week.' },
        flow: [
          { title: 'Plan the cycle together', body: 'Pull issues from the backlog, watch the points add up against your velocity and start.', feature: 'cycles' },
          { title: 'Branch from the issue', body: 'Copy the branch name with a shortcut. The key inside it is the link between code and plan.', feature: 'keyboard' },
          { title: 'Let the pull request report progress', body: 'Draft, ready and merged each move the card. Reviews and checks show on it.', feature: 'pull-requests' },
          { title: 'Look at the burndown on Wednesday', body: 'Completed points against the ideal pace, while there is still time to drop something.', feature: 'insights' },
        ],
        setup: { intro: 'Five columns cover most teams. Put a WIP limit on the two in the middle.', columns: [
          { name: 'Backlog', purpose: 'Agreed, not scheduled' },
          { name: 'Todo', purpose: 'In this cycle' },
          { name: 'In Progress', purpose: 'A draft pull request moves cards here' },
          { name: 'In Review', purpose: 'Ready for review moves cards here' },
          { name: 'Done', purpose: 'Merging moves cards here' },
        ] },
        notFor: 'If your code lives on GitLab or Bitbucket, the automatic parts will not work. Sync is for GitHub only.',
        features: ['pull-requests', 'cycles', 'boards', 'insights'],
      },
      {
        slug: 'open-source-maintainers',
        name: 'Open source maintainers',
        icon: 'i-hugeicons-github',
        short: 'One queue for every repository',
        headline: 'Triage twenty repositories from one queue',
        summary: 'Reports from every repository land in one place. Answer them there and your reply appears on GitHub.',
        screen: 'triage',
        problem: { title: 'Notifications are not a to-do list', body: 'Issues arrive across a dozen repositories, half of them duplicates. Your own plans sit in a separate document that contributors never see.' },
        flow: [
          { title: 'Connect the repositories', body: 'Choose from your personal and organization repositories. Each can feed its own project.', feature: 'github-sync' },
          { title: 'Work through triage', body: 'Accept, decline, link a duplicate or snooze until you have time to reproduce it.', feature: 'triage' },
          { title: 'Reply once', body: 'Comments written on the card are posted to the issue, so contributors never need an account.', feature: 'issue-details' },
          { title: 'Publish a release plan', body: 'Push a cycle to a GitHub milestone and contributors can see what is coming.', feature: 'cycles' },
        ],
        setup: { intro: 'Keep incoming reports apart from work you have promised.', columns: [
          { name: 'Triage', purpose: 'New reports from every repository' },
          { name: 'Accepted', purpose: 'Confirmed, open to contributors' },
          { name: 'In Progress', purpose: 'Someone has a pull request' },
          { name: 'Next release', purpose: 'Merged, waiting for a tag' },
          { name: 'Done', purpose: 'Released' },
        ] },
        notFor: 'If you maintain one small repository, GitHub Issues with a few labels is enough.',
        features: ['github-sync', 'triage', 'pull-requests', 'lists-and-views'],
      },
      {
        slug: 'agencies',
        name: 'Agencies and studios',
        icon: 'i-hugeicons-briefcase-01',
        short: 'A project per client, one team view',
        headline: 'Every client on their own board, your team on one page',
        summary: 'Give each client a project with its own key and repository, and still see who is booked solid this week.',
        screen: 'team',
        problem: { title: 'Six clients, six tools', body: 'Work is spread over client trackers and a shared spreadsheet. Nobody can say who has room for the urgent request that just arrived.' },
        flow: [
          { title: 'Create a project per client', body: 'Each has its own key prefix, columns and color, so ACME-12 is never confused with ORB-12.', feature: 'boards' },
          { title: 'Check the load before you promise', body: 'The team page shows open work per person across every client.', feature: 'team-workload' },
          { title: 'Start projects from templates', body: 'Reuse the same launch checklist and bug report on every engagement.', feature: 'issue-details' },
          { title: 'Hand over cleanly', body: 'Export the project as CSV, JSON or Markdown when the engagement ends.', feature: 'import-export' },
        ],
        setup: { intro: 'The extra column for client feedback keeps waiting work out of your WIP.', columns: [
          { name: 'Briefed', purpose: 'Scoped and estimated' },
          { name: 'In Progress', purpose: 'Your team is on it' },
          { name: 'With client', purpose: 'Waiting for feedback' },
          { name: 'Done', purpose: 'Approved' },
        ] },
        notFor: 'There is no time tracking or invoicing, and everyone in a team can see its projects. Use a separate team for clients who need access.',
        features: ['team-workload', 'boards', 'import-export', 'roadmap'],
      },
      {
        slug: 'solo-developers',
        name: 'Solo developers',
        icon: 'i-hugeicons-user',
        short: 'Side projects without the overhead',
        headline: 'Keep every side project where you left it',
        summary: 'A private workspace for all your repositories, quick enough that writing an issue is easier than remembering it.',
        screen: 'mine',
        problem: { title: 'Ideas live in five places', body: 'Some are GitHub issues, some are in a notes app and the good one was in your head on Tuesday.' },
        flow: [
          { title: 'Capture before you forget', body: 'Use the global shortcut in the Mac app, or press C in the browser.', feature: 'mac-app' },
          { title: 'Keep public and private apart', body: 'Cards stay private until you publish one as a GitHub issue.', feature: 'github-sync' },
          { title: 'Pick up where you stopped', body: 'My issues shows what is open across every project.', feature: 'inbox' },
        ],
        setup: { intro: 'Three columns, and a limit of one or two in the middle.', columns: [
          { name: 'Later', purpose: 'Everything you might do' },
          { name: 'Now', purpose: 'At most two things' },
          { name: 'Done', purpose: 'Proof that you finish things' },
        ] },
        notFor: 'If a text file works for you, keep the text file.',
        features: ['keyboard', 'mac-app', 'github-sync', 'self-hosting'],
      },
    ],
  },
  {
    id: 'job',
    title: 'By job',
    useCases: [
      {
        slug: 'sprint-planning',
        name: 'Sprint planning',
        icon: 'i-hugeicons-refresh',
        short: 'Commit to a number you can hit',
        headline: 'Plan the sprint from what you actually finished',
        summary: 'Use the points you completed in past cycles, see scope creep as it happens and carry leftovers forward on purpose.',
        screen: 'cycles',
        problem: { title: 'Every sprint starts too full', body: 'Estimates are optimistic, extra work slips in midweek and the leftovers roll over without anyone deciding they should.' },
        flow: [
          { title: 'Start from velocity', body: 'Average completed points across recent cycles give you a realistic ceiling.', feature: 'insights' },
          { title: 'Fill the cycle', body: 'Move issues in from the backlog until the total meets that number.', feature: 'cycles' },
          { title: 'Watch scope, not only progress', body: 'The total for the cycle sits beside the chart, so extra work has nowhere to hide.', feature: 'insights' },
          { title: 'Close it on purpose', body: 'Choose whether each leftover goes to the next cycle or back to the backlog.', feature: 'cycles' },
        ],
        setup: { intro: 'Estimate in points and keep one cycle active per project.', columns: [
          { name: 'Backlog', purpose: 'Estimated and ordered' },
          { name: 'Todo', purpose: 'In the active cycle' },
          { name: 'In Progress', purpose: 'Limited to the size of the team' },
          { name: 'Done', purpose: 'Counts toward velocity' },
        ] },
        notFor: 'Teams that run several overlapping sprints on one project will find a single active cycle too strict.',
        features: ['cycles', 'insights', 'boards', 'team-workload'],
      },
      {
        slug: 'bug-tracking',
        name: 'Bug tracking',
        icon: 'i-hugeicons-bug-01',
        short: 'From report to released fix',
        headline: 'Follow a bug from the report to the release',
        summary: 'Reports arrive in triage, duplicates are linked, and the fix is tied to the pull request and deployment that carried it.',
        screen: 'drawer',
        problem: { title: 'Is it fixed yet?', body: 'The bug was reported three times, fixed once and nobody can tell support whether the release went out.' },
        flow: [
          { title: 'Ask for the right details', body: 'Save a bug template with steps, expected result and version, and every report starts from it.', feature: 'issue-details' },
          { title: 'Collapse duplicates', body: 'Link repeat reports to the first one and close them in the same step.', feature: 'triage' },
          { title: 'Fix it on a branch with the key', body: 'The issue shows the pull request, its review and its checks.', feature: 'pull-requests' },
          { title: 'See it go live', body: 'Your deploy job reports the release and the issue shows the environment it reached.', feature: 'deployments' },
        ],
        setup: { intro: 'Group the list by priority and save a view for anything urgent and unassigned.', columns: [
          { name: 'Reported', purpose: 'Not yet reproduced' },
          { name: 'Confirmed', purpose: 'Reproduced, has a priority' },
          { name: 'Fixing', purpose: 'Has an owner and a branch' },
          { name: 'In Review', purpose: 'Pull request is open' },
          { name: 'Fixed', purpose: 'Merged' },
        ] },
        notFor: 'ProjectsHQ does not collect crashes or stack traces. Pair it with an error tracker and create issues through the API.',
        features: ['triage', 'issue-details', 'deployments', 'pull-requests'],
      },
      {
        slug: 'release-planning',
        name: 'Release planning',
        icon: 'i-hugeicons-rocket-01',
        short: 'Dates that come from the work',
        headline: 'Answer when it ships without a new spreadsheet',
        summary: 'Put cycles and deadlines on one timeline, spot what is blocked and share a roadmap that is always current.',
        screen: 'roadmap',
        problem: { title: 'The roadmap was true in March', body: 'It is a slide, it was drawn by hand and three dates on it have already passed.' },
        flow: [
          { title: 'Break the release down', body: 'Use a parent issue with sub-issues, and mark what blocks what.', feature: 'issue-details' },
          { title: 'Place it on the timeline', body: 'Set due dates and cycles. The roadmap draws itself from them.', feature: 'roadmap' },
          { title: 'Find the trouble early', body: 'The overview lists overdue, urgent and unassigned work.', feature: 'insights' },
          { title: 'Write the notes from the export', body: 'The Markdown export gives you the first draft of the release notes.', feature: 'import-export' },
        ],
        setup: { intro: 'Keep a single project for the release, with labels for each area.', columns: [
          { name: 'Planned', purpose: 'In scope for this release' },
          { name: 'Building', purpose: 'Someone is on it' },
          { name: 'Testing', purpose: 'Merged, being checked' },
          { name: 'Ready', purpose: 'Can ship today' },
        ] },
        notFor: 'Programs that need resource leveling or critical path scheduling should use a dedicated planning tool.',
        features: ['roadmap', 'insights', 'issue-details', 'cycles'],
      },
      {
        slug: 'self-hosted-tracking',
        name: 'Self-hosted tracking',
        icon: 'i-hugeicons-server-stack-01',
        short: 'Keep project data on your server',
        headline: 'Project tracking that never leaves your server',
        summary: 'Run ProjectsHQ yourself on one machine, with a SQLite file you can copy, inspect and keep.',
        screen: 'overview',
        problem: { title: 'The data cannot go to another vendor', body: 'A contract, a regulator or plain preference says project data stays on machines you control. Many hosted trackers have no version you can run.' },
        flow: [
          { title: 'Install it on one machine', body: 'Clone the repository, set a key and run the migrations. There is no database server to manage.', feature: 'self-hosting' },
          { title: 'Bring in existing issues', body: 'Import CSV or JSON files with a preview before anything is saved.', feature: 'import-export' },
          { title: 'Connect your own systems', body: 'Use the API and signed webhooks for chat alerts, reports and backups.', feature: 'api-and-webhooks' },
        ],
        setup: { intro: 'Back up two things and test the restore.', columns: [
          { name: 'The SQLite file', purpose: 'Every issue, comment and setting' },
          { name: 'APP_KEY', purpose: 'Decrypts stored GitHub tokens and webhook secrets' },
        ] },
        notFor: 'You are responsible for updates, TLS and backups. If you would rather not be, use projectshq.org.',
        features: ['self-hosting', 'api-and-webhooks', 'import-export', 'github-sync'],
      },
    ],
  },
]

export const useCases: UseCase[] = useCaseGroups.flatMap(group => group.useCases)

export function findUseCase(slug: string): { useCase: UseCase, group: UseCaseGroup } | null {
  for (const group of useCaseGroups) {
    const useCase = group.useCases.find(item => item.slug === slug)
    if (useCase)
      return { useCase, group }
  }
  return null
}
