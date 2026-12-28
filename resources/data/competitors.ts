/**
 * The comparison pages (/compare/{slug}). Every claim about another product
 * comes from that company's own pages, listed in `sources` and read on `asOf`.
 * When one changes, update the row and the date together.
 */
export interface ComparisonRow {
  topic: string
  us: string
  them: string
}

export interface Competitor {
  slug: string
  name: string
  icon: string
  short: string
  headline: string
  summary: string
  /** Reasons to choose the other product. Written to be true and useful. */
  chooseThem: string[]
  chooseUs: string[]
  rows: ComparisonRow[]
  /** The difference that matters most, in a paragraph. */
  difference: { title: string, body: string }
  moving: { intro: string, steps: string[] }
  sources: Array<{ label: string, href: string }>
}

export const asOf = 'December 27, 2026'

const us = {
  price: 'Free',
  hosting: 'Use projectshq.org or run it yourself',
  github: 'Issues, comments, labels and assignees, both ways, for several repositories',
  prs: 'Draft, ready and merged move the card',
  timeline: 'Included',
  sprints: 'Cycles with carryover, burndown and velocity',
  apps: 'Web and a native Mac app (release candidate, Apple silicon)',
  exportFormats: 'CSV, JSON and Markdown',
}

export const competitors: Competitor[] = [
  {
    slug: 'linear',
    name: 'Linear',
    icon: 'i-hugeicons-layers-01',
    short: 'Fast, polished, hosted only',
    headline: 'ProjectsHQ and Linear, compared',
    summary: 'Both are quick, keyboard-first trackers for software teams. Linear is more mature. ProjectsHQ is free, can run on your server and syncs many GitHub repositories.',
    chooseThem: [
      'You want a mature product with integrations for Slack, Figma and Sentry.',
      'You need enterprise plans and a vendor to call.',
      'Your team already works there and is happy.',
    ],
    chooseUs: [
      'You keep work in GitHub Issues across several repositories.',
      'You want to host it yourself.',
      'You would pass 250 issues and do not want to pay per person.',
    ],
    rows: [
      { topic: 'Price', us: us.price, them: 'Free plan, then $10 or $16 per user a month, billed yearly' },
      { topic: 'Free plan limits', us: 'No paid tier to move up to', them: '250 issues and 2 teams, unlimited members' },
      { topic: 'Hosting', us: us.hosting, them: 'Hosted; no self-hosted plan on its pricing page' },
      { topic: 'GitHub Issues', us: us.github, them: 'One-way or two-way per repository, with one two-way repository per team' },
      { topic: 'Existing GitHub issues', us: 'Open and closed issues are pulled in on the first sync', them: 'Sync covers new issues; history goes through the importer' },
      { topic: 'Pull requests', us: us.prs, them: 'Linked by branch, title or description, and can change status' },
      { topic: 'Integrations', us: 'GitHub, API and signed webhooks', them: 'GitHub, Slack, Figma, Sentry and a GraphQL API' },
    ],
    difference: { title: 'How each one treats GitHub Issues', body: 'Linear is where the work lives and GitHub is connected to it. A team can have one repository in two-way sync at a time. ProjectsHQ expects you to have many repositories with issues already in them, and keeps each one matched to a project.' },
    moving: { intro: 'Linear can export your issues as CSV, and ProjectsHQ reads the column names it uses.', steps: ['Create a project and name its columns after your Linear statuses.', 'Export from Linear and import the file in batches of up to 250 issues.', 'Check the preview. Priorities, labels, due dates and estimates are mapped for you.', 'Connect GitHub last, so linked issues are matched once.'] },
    sources: [{ label: 'Linear pricing', href: 'https://linear.app/pricing' }, { label: 'Linear GitHub docs', href: 'https://linear.app/docs/github' }, { label: 'Linear features', href: 'https://linear.app/features' }],
  },
  {
    slug: 'github-projects',
    name: 'GitHub Projects',
    icon: 'i-hugeicons-github',
    short: 'Already there, inside GitHub',
    headline: 'ProjectsHQ and GitHub Projects, compared',
    summary: 'GitHub Projects sits next to your code at no extra cost. ProjectsHQ adds triage, cycles with carryover and workload, and keeps GitHub Issues as the record.',
    chooseThem: [
      'Everyone involved has a GitHub account and is comfortable there.',
      'You want one tool and no sync at all.',
      'You rely on custom fields and GitHub Actions automation.',
    ],
    chooseUs: [
      'You need private planning that does not become a GitHub issue.',
      'You want a triage queue, WIP limits and velocity without building them from fields.',
      'You prefer keyboard shortcuts and a native Mac app.',
    ],
    rows: [
      { topic: 'Price', us: us.price, them: 'Included with GitHub, on the free plan too' },
      { topic: 'Issues', us: us.github, them: 'Native. The project is made of your issues and pull requests' },
      { topic: 'Views', us: 'Board, list, roadmap, team, triage and inbox', them: 'Table, board and roadmap' },
      { topic: 'Sprints', us: us.sprints, them: 'Iteration fields, with burn up charts in insights' },
      { topic: 'Custom fields', us: 'Not available', them: 'Up to 50 fields per project' },
      { topic: 'Self-hosting', us: us.hosting, them: 'Through GitHub Enterprise Server' },
      { topic: 'Private cards', us: 'Cards stay private until you publish them', them: 'Draft items and private projects' },
    ],
    difference: { title: 'A layer on top, or a place of its own', body: 'GitHub Projects is a flexible table over your issues. You shape it with fields and automation. ProjectsHQ comes with decisions made: what a cycle is, what happens to leftovers and where new reports wait.' },
    moving: { intro: 'You do not have to leave. Both can point at the same issues.', steps: ['Connect GitHub and turn on the repositories you want.', 'Existing issues appear in their columns after the first sync.', 'Recreate iterations as cycles, and push them back as milestones if you like.', 'Keep the GitHub project running until the team is sure.'] },
    sources: [{ label: 'About GitHub Projects', href: 'https://docs.github.com/en/issues/planning-and-tracking-with-projects/learning-about-projects/about-projects' }, { label: 'GitHub Projects insights', href: 'https://docs.github.com/en/issues/planning-and-tracking-with-projects/viewing-insights-from-your-project/about-insights-for-projects' }, { label: 'GitHub pricing', href: 'https://github.com/pricing' }],
  },
  {
    slug: 'jira',
    name: 'Jira',
    icon: 'i-hugeicons-layers-01',
    short: 'Deep workflows for large companies',
    headline: 'ProjectsHQ and Jira, compared',
    summary: 'Jira can model almost any process and has the administration to match. ProjectsHQ covers boards, sprints and a roadmap for software teams, with much less to set up.',
    chooseThem: [
      'You need custom workflows, permissions and automation across departments.',
      'Compliance or procurement requires an established vendor.',
      'You depend on apps from the Atlassian ecosystem.',
    ],
    chooseUs: [
      'You would rather plan work than administer workflows.',
      'Your issues live on GitHub and should stay there.',
      'You want to host it yourself.',
    ],
    rows: [
      { topic: 'Price', us: us.price, them: 'Free plan, then listed at $8.48 or $15.56 per user a month' },
      { topic: 'Free plan limits', us: 'No paid tier to move up to', them: '10 users and 2 GB of storage' },
      { topic: 'GitHub Issues', us: us.github, them: 'The GitHub app links branches, commits and pull requests; its docs do not mention syncing GitHub Issues' },
      { topic: 'Pull requests', us: us.prs, them: 'Linked by work item key in the branch, commit or title' },
      { topic: 'Views', us: 'Board, list, cycles, roadmap, team and triage', them: 'Backlog, list, board, timeline, calendar and summary' },
      { topic: 'Hosting', us: us.hosting, them: 'Cloud. New customers can no longer buy Data Center, which ends on March 28, 2029' },
      { topic: 'Workflows', us: 'Columns with a state, no custom rules', them: 'Custom workflows and automation' },
      { topic: 'Mobile apps', us: 'Web on mobile', them: 'iOS and Android' },
    ],
    difference: { title: 'Process you design, or process included', body: 'Jira asks you to describe how your company works and then enforces it. That is worth it when several departments share one system. A team of eight usually wants a board, a sprint and a link to the pull request.' },
    moving: { intro: 'ProjectsHQ understands Jira names such as Issue Type and priorities from Trivial to Blocker.', steps: ['Export a filter from Jira as CSV.', 'Create a project with columns named after your Jira statuses.', 'Import in batches of up to 250 issues and read the preview.', 'Leave closed history in Jira and link to it when you need it.'] },
    sources: [{ label: 'Jira pricing', href: 'https://www.atlassian.com/software/jira/pricing' }, { label: 'GitHub for Atlassian', href: 'https://support.atlassian.com/jira-cloud-administration/docs/integrate-with-github/' }, { label: 'Data Center timeline', href: 'https://www.atlassian.com/blog/announcements/atlassian-ascend' }],
  },
  {
    slug: 'trello',
    name: 'Trello',
    icon: 'i-hugeicons-kanban',
    short: 'Simple boards for anyone',
    headline: 'ProjectsHQ and Trello, compared',
    summary: 'Trello is the easiest board to explain to anyone. ProjectsHQ is for software work, where issues have keys, sprints have numbers and cards should follow pull requests.',
    chooseThem: [
      'The board is for an event, a household or a marketing calendar.',
      'You want polished iOS and Android apps.',
      'Nobody on the board writes code.',
    ],
    chooseUs: [
      'You plan in sprints and want velocity.',
      'GitHub should update the board without anyone attaching links.',
      'You want a timeline without a paid plan.',
    ],
    rows: [
      { topic: 'Price', us: us.price, them: 'Free plan, then $5, $10 or $17.50 per user a month, billed annually' },
      { topic: 'Free plan limits', us: 'No paid tier to move up to', them: '10 boards and 10 collaborators per workspace' },
      { topic: 'GitHub', us: us.github, them: 'Attach a branch, commit, issue or pull request to a card with a Power-Up' },
      { topic: 'Sprints', us: us.sprints, them: 'Not listed on its pricing page' },
      { topic: 'Timeline', us: us.timeline, them: 'Premium and Enterprise plans' },
      { topic: 'Hosting', us: us.hosting, them: 'Cloud only' },
      { topic: 'Mobile apps', us: 'Web on mobile', them: 'iOS and Android on every plan' },
    ],
    difference: { title: 'A card, or an issue', body: 'A Trello card is a blank note, which is why it suits so many things. An issue in ProjectsHQ has a key, a state, an estimate and a history, so a branch name can refer to it and a chart can count it.' },
    moving: { intro: 'Keep Trello for the boards that suit it and move the engineering one.', steps: ['Create columns that match your Trello lists.', 'Save the cards as a CSV with title, status, labels and due date columns.', 'Import the file and check the preview.', 'Connect the repository so cards start moving with pull requests.'] },
    sources: [{ label: 'Trello pricing', href: 'https://trello.com/pricing' }, { label: 'Trello GitHub Power-Up', href: 'https://support.atlassian.com/trello/docs/using-the-github-power-up/' }],
  },
  {
    slug: 'asana',
    name: 'Asana',
    icon: 'i-hugeicons-tick-double-02',
    short: 'Work management across departments',
    headline: 'ProjectsHQ and Asana, compared',
    summary: 'Asana coordinates work across a whole company. ProjectsHQ is narrower on purpose: software projects, GitHub and the people who ship them.',
    chooseThem: [
      'Marketing, operations and product need to share one tool.',
      'You need goals, portfolios and approvals across teams.',
      'You rely on its catalog of over 100 integrations.',
    ],
    chooseUs: [
      'Your team is more than two people and you want to stay on a free plan.',
      'Issues on GitHub are where the work starts.',
      'You need to run the tool on your own server.',
    ],
    rows: [
      { topic: 'Price', us: us.price, them: 'Free plan, then $10.99 or $24.99 per user a month, billed annually' },
      { topic: 'Free plan limits', us: 'No paid tier to move up to', them: '2 users, with unlimited tasks and projects' },
      { topic: 'GitHub', us: us.github, them: 'Shows review, build and pull request status on tasks' },
      { topic: 'Timeline', us: us.timeline, them: 'From the Starter plan' },
      { topic: 'Hosting', us: us.hosting, them: 'Hosted only, with no plan to offer an internal version' },
      { topic: 'Mobile apps', us: 'Web on mobile', them: 'iOS and Android on every plan' },
    ],
    difference: { title: 'The whole company, or the software team', body: 'Asana is built so every department can follow a plan. That breadth means a developer sees fields and views made for someone else. ProjectsHQ assumes the reader knows what a pull request is and saves the space.' },
    moving: { intro: 'Move the engineering project and leave the rest where it is.', steps: ['Export the project from Asana as CSV.', 'Rename the headers to title, status, priority, labels and due date.', 'Import and check the preview.', 'Turn on the matching GitHub repositories.'] },
    sources: [{ label: 'Asana pricing', href: 'https://asana.com/pricing' }, { label: 'Asana and GitHub', href: 'https://asana.com/apps/github' }],
  },
  {
    slug: 'clickup',
    name: 'ClickUp',
    icon: 'i-hugeicons-folder-library',
    short: 'Tasks, docs and whiteboards together',
    headline: 'ProjectsHQ and ClickUp, compared',
    summary: 'ClickUp aims to replace several tools at once. ProjectsHQ does one job: planning and tracking software work next to GitHub.',
    chooseThem: [
      'You want documents, whiteboards and tasks under one subscription.',
      'You enjoy tailoring a tool to every team.',
      'You need apps for Mac, Windows, iOS and Android today.',
    ],
    chooseUs: [
      'You want fewer settings and a faster start.',
      'Two-way GitHub Issues sync matters more than built-in documents.',
      'You want your data in a file you hold.',
    ],
    rows: [
      { topic: 'Price', us: us.price, them: 'Free plan, then $9 or $17 per user a month, billed yearly' },
      { topic: 'Free plan limits', us: 'No paid tier to move up to', them: '60 MB of storage and 5 spaces, unlimited members' },
      { topic: 'GitHub', us: us.github, them: 'Links commits, branches, pull requests and issues to tasks' },
      { topic: 'Timeline', us: us.timeline, them: 'From the Business plan, with a trial below it' },
      { topic: 'Documents and whiteboards', us: 'Not available', them: 'Included, with limits on the free plan' },
      { topic: 'Hosting', us: us.hosting, them: 'Hosted; no self-hosted plan on its pricing page' },
      { topic: 'Apps', us: us.apps, them: 'Mac, Windows, iOS and Android' },
    ],
    difference: { title: 'One tool for everything, or one job done well', body: 'ClickUp has a feature for almost any request, and each brings settings with it. ProjectsHQ leaves out documents, chat and time tracking, so there is less to learn and less to keep tidy.' },
    moving: { intro: 'Start with one list and see how it feels.', steps: ['Export the list from ClickUp as CSV.', 'Name your columns after its statuses.', 'Rename the headers to title, status, priority, labels and due date.', 'Import and check the preview before saving.'] },
    sources: [{ label: 'ClickUp pricing', href: 'https://clickup.com/pricing' }, { label: 'ClickUp and GitHub', href: 'https://clickup.com/integrations/github' }],
  },
]

export function findCompetitor(slug: string): Competitor | null {
  return competitors.find(item => item.slug === slug) ?? null
}
