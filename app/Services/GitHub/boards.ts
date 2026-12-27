import type { GitHubIssue } from './client'
import { db } from '@stacksjs/database/runtime'
import { availableKeyPrefix, type BoardRow, type ColumnRow, createDefaultColumns, deriveKeyPrefix, slugify } from '../../Support/access'
import { type GithubRepoRow, rows, withRepository } from './repository'

export interface CardLabel {
  name: string
  color: string
}

export function normalizeLabels(raw: GitHubIssue['labels']): CardLabel[] {
  if (!Array.isArray(raw))
    return []
  return raw
    .map((item) => {
      if (typeof item === 'string')
        return { name: item, color: '#64748b' }
      const name = String(item?.name || '').trim()
      if (!name)
        return null
      const color = item?.color ? (item.color.startsWith('#') ? item.color : `#${item.color}`) : '#64748b'
      return { name, color }
    })
    .filter((v): v is CardLabel => v !== null)
}

export function inferPriorityFromLabels(labels: CardLabel[]): 'urgent' | 'high' | 'medium' | 'low' {
  const names = labels.map(l => l.name.toLowerCase())
  if (names.some(n => /\burgent\b/.test(n) || /\bcritical\b/.test(n) || n === 'p0' || n === 'sev0' || n === 'blocker'))
    return 'urgent'
  if (names.some(n => /\bhigh\b/.test(n) || n === 'p1' || n === 'sev1' || n === 'important'))
    return 'high'
  if (names.some(n => /\blow\b/.test(n) || n === 'p3' || n === 'minor' || n === 'good first issue'))
    return 'low'
  return 'medium'
}

export function inferCardTypeFromLabels(labels: CardLabel[]): 'bug' | 'feature' | 'epic' | 'issue' | 'task' {
  const names = labels.map(l => l.name.toLowerCase())
  if (names.some(n => /\bbug\b/.test(n) || /\bdefect\b/.test(n)))
    return 'bug'
  if (names.some(n => /\bepic\b/.test(n)))
    return 'epic'
  if (names.some(n => n === 'enhancement' || /\bfeature\b/.test(n)))
    return 'feature'
  return 'issue'
}

export function pickColumnForIssue(columns: ColumnRow[], state: string, labels: CardLabel[]): ColumnRow {
  const labelSet = new Set(labels.map(l => l.name.toLowerCase()))
  if (state === 'closed') {
    const closedCol = columns.find(c => c.github_state_mapping === 'closed')
    if (closedCol)
      return closedCol
  }

  for (const col of columns) {
    if (col.github_label_mapping && labelSet.has(col.github_label_mapping.toLowerCase()))
      return col
  }

  // Default open column: prefer "To Do" (open + no label mapping), then first open column, then first column
  const defaultOpen = columns.find(c => c.github_state_mapping === 'open' && !c.github_label_mapping)
    ?? columns.find(c => c.github_state_mapping === 'open')
    ?? columns[0]
  if (!defaultOpen)
    throw new Error('Board has no columns configured for GitHub sync')
  return defaultOpen
}

export async function boardColumns(boardId: number): Promise<ColumnRow[]> {
  const columns = await rows<ColumnRow>('SELECT * FROM board_columns WHERE board_id = ? ORDER BY position, id', [boardId])
  return columns.length ? columns : createDefaultColumns(boardId)
}

/** Call inside a transaction so creating the board and its columns is atomic. */
export async function ensureBoardForRepo(workspaceId: number, repo: GithubRepoRow): Promise<{ board: BoardRow, columns: ColumnRow[] }> {
  if (repo.board_id !== null && (!Number.isSafeInteger(repo.board_id) || repo.board_id < 1))
    throw new Error('Select an active board in this workspace')
  const dedicated = Boolean(repo.auto_create_board)
  const slug = dedicated ? slugify(repo.full_name.replace('/', '-')) : 'github-issues'
  const alternate = `${slug}-${dedicated ? repo.github_repo_id : 'all'}`
  let [board] = repo.board_id
    ? await rows<BoardRow>('SELECT * FROM boards WHERE workspace_id = ? AND id = ?', [workspaceId, repo.board_id])
    : await rows<BoardRow>(
        `SELECT * FROM boards WHERE workspace_id = ? AND github_repo_full_name IS ?
         AND (slug IN (?, ?) OR ? = 1) ORDER BY id LIMIT 1`,
        [workspaceId, dedicated ? repo.full_name : null, slug, alternate, dedicated ? 1 : 0],
      )

  if ((repo.board_id && !board) || board?.is_archived)
    throw new Error('Select an active board in this workspace')
  const now = new Date().toISOString()
  if (!board) {
    const occupied = await rows('SELECT id FROM boards WHERE workspace_id = ? AND slug = ?', [workspaceId, slug])
    const inserted = await rows<BoardRow>(
      `INSERT INTO boards (workspace_id, name, slug, key_prefix, description, icon, color, default_view, github_repo_full_name, next_card_number, is_archived, position, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'board', ?, 1, 0, (SELECT COUNT(*) FROM boards WHERE workspace_id = ?), ?, ?) RETURNING *`,
      [
        workspaceId,
        dedicated ? repo.name : 'GitHub Issues',
        occupied.length ? alternate : slug,
        await availableKeyPrefix(workspaceId, dedicated ? deriveKeyPrefix(repo.name) : 'GH'),
        dedicated ? repo.description || `Synced issues from ${repo.full_name}` : 'Issues synced from GitHub repositories.',
        dedicated ? 'i-hugeicons-git-branch' : 'i-hugeicons-github',
        dedicated ? '#2563eb' : '#0d9488',
        dedicated ? repo.full_name : null,
        workspaceId,
        now,
        now,
      ],
    )
    board = inserted[0]
  }
  if (!board)
    throw new Error('Could not create the destination board')
  if (repo.board_id !== board.id)
    await db.unsafe('UPDATE github_repos SET board_id = ?, updated_at = ? WHERE id = ?', [board.id, now, repo.id])
  return { board, columns: await boardColumns(board.id) }
}

export async function remapRepository(connectionId: number, repoId: number, boardId: number | null, dedicated: boolean): Promise<void> {
  await withRepository(connectionId, repoId, ({ conn, repo, lease }) => lease.commit(async () => {
    const { board, columns } = await ensureBoardForRepo(conn.workspace_id, {
      ...repo,
      board_id: boardId === repo.board_id && dedicated !== Boolean(repo.auto_create_board) ? null : boardId,
      auto_create_board: dedicated ? 1 : 0,
    })
    const cards = await rows<{ id: number, slug: string, github_state: string, labels_json: string }>(
      `SELECT c.id, col.slug, c.github_state, c.labels_json FROM cards c
       JOIN boards b ON b.id = c.board_id AND b.workspace_id = c.github_workspace_id
       JOIN board_columns col ON col.id = c.column_id AND col.board_id = c.board_id
       WHERE c.github_workspace_id = ? AND c.github_repo_id = ? AND c.board_id != ?`,
      [conn.workspace_id, repo.github_repo_id, board.id],
    )
    const now = new Date().toISOString()
    const maxRows = await rows<{ column_id: number, pos: number }>(
      'SELECT column_id, COALESCE(MAX(position), -1) + 1 AS pos FROM cards WHERE board_id = ? GROUP BY column_id',
      [board.id],
    )
    const nextPosByCol = new Map<number, number>(maxRows.map(r => [Number(r.column_id), Number(r.pos ?? 0)]))
    const colBySlug = new Map(columns.map(c => [c.slug, c]))
    for (const card of cards) {
      const col = colBySlug.get(card.slug)
        ?? pickColumnForIssue(columns, card.github_state, normalizeLabels(JSON.parse(card.labels_json || '[]')))
      const pos = nextPosByCol.get(Number(col.id)) ?? 0
      nextPosByCol.set(Number(col.id), pos + 1)
      await db.unsafe(
        'UPDATE cards SET board_id = ?, column_id = ?, sprint_id = NULL, revision = revision + 1, updated_at = ?, position = ? WHERE id = ?',
        [board.id, col.id, now, pos, card.id],
      )
    }
    await db.unsafe('UPDATE github_repos SET board_id = ?, auto_create_board = ?, etag = NULL, updated_at = ? WHERE id = ?',
      [board.id, dedicated ? 1 : 0, now, repo.id])
  }))
}
