interface InboxUser {
  id: number
  name?: string | null
  email?: string | null
}

/** What reaches someone's inbox: their cards, mentions of them and linked pull requests, never their own activity. */
export function inboxFilter(user: InboxUser): { sql: string, params: unknown[], mentions: (text: string) => boolean } {
  const firstName = String(user.name || '').trim().toLowerCase().split(/\s+/)[0] || ''
  const emailHandle = String(user.email || '').trim().toLowerCase().split('@')[0] || ''
  const like = (name: string) => name ? `%@${name.replace(/[\\%_]/g, '\\$&')}%` : '%@__never__%'
  const patterns = [firstName, emailHandle].filter(Boolean).map((name) => {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    return new RegExp(`(?:^|[\\s(\\[.,;:!?"'])@${escaped}(?=$|[\\s)\\].,;:!?"'])`, 'i')
  })
  return {
    sql: `((a.actor_user_id IS NOT NULL AND a.actor_user_id != ?) OR (a.actor_user_id IS NULL AND LOWER(COALESCE(a.actor_name, '')) != LOWER(?)))
      AND (c.assignee_user_id = ?
        OR LOWER(a.summary) LIKE ? ESCAPE '\\'
        OR LOWER(a.summary) LIKE ? ESCAPE '\\'
        OR a.action = 'github.pr_linked')`,
    params: [user.id, user.name || '', user.id, like(firstName), like(emailHandle)],
    // LIKE also finds @samuel for @sam, so a match on the text alone is checked again.
    mentions: text => patterns.some(pattern => pattern.test(text)),
  }
}

const SNIPPET = 140

/** The start of a comment, followed by anyone mentioned after it, so their inbox still hears of it. */
export function commentSnippet(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim()
  if (flat.length <= SNIPPET)
    return flat
  const head = flat.slice(0, SNIPPET)
  const named = new Set(head.toLowerCase().match(/@[\w.-]+/g))
  // Reads from one character early, so a name cut in half still counts as after the snippet.
  const later = [...new Set((flat.match(/(?<=^|[\s([.,;:!?"'])@[\w.-]*\w/g) ?? []))]
    .filter(name => !named.has(name.toLowerCase()) && name.length <= 60)
    .slice(0, 10)
  return `${head}...${later.length ? ` ${later.join(' ')}` : ''}`
}
