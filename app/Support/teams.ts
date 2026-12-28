import { db } from '@stacksjs/database'
import { canManageWorkspace, currentUser, ensureTeamMemberBoard, ensureUserWorkspace, jsonResponse, readJsonBody, resolveUserTeamContext } from './access'
import { first, rows } from './cards'
import { publishWorkspaceEvent } from './events'

export async function teamBoards(request: any, provision: boolean) {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const context = await resolveUserTeamContext(user.id, request)
  const workspace = await ensureUserWorkspace(user, request, context)
  const roster = context.activeTeam?.members ?? [{ ...user, user_id: user.id, role: 'owner' }]
  const created: number[] = []
  const existing: number[] = []
  const failed: number[] = []
  if (provision) {
    for (const [i, member] of roster.entries()) {
      try {
        const result = await ensureTeamMemberBoard(workspace.id, member, i)
        const group = result.created ? created : existing
        group.push(member.user_id)
      }
      catch {
        failed.push(member.user_id)
      }
    }
  }

  const offset = Math.max(0, Math.trunc(Number(new URL(request.url, 'http://localhost').searchParams.get('offset')) || 0))
  const closedExpr = `(col.state_category IN ('completed', 'canceled') OR (col.state_category IS NULL AND col.github_state_mapping = 'closed'))`
  const openExpr = `NOT ${closedExpr}`
  const startedExpr = `(col.state_category = 'started' OR (col.state_category IS NULL AND col.slug = 'in-progress'))`
  // UNION removes the duplicate when an assigned card is on its assignee's own board.
  const assignments = `WITH assigned AS (
    SELECT c.id, b.member_user_id AS member FROM cards c JOIN boards b ON b.id = c.board_id
      WHERE b.workspace_id = ? AND b.member_user_id IS NOT NULL AND b.is_archived = 0 AND c.is_archived = 0
    UNION
    SELECT c.id, c.assignee_user_id FROM cards c JOIN boards b ON b.id = c.board_id
      WHERE b.workspace_id = ? AND c.assignee_user_id IS NOT NULL AND b.is_archived = 0 AND c.is_archived = 0
  )`
  const [boards, totals, page] = await Promise.all([
    rows(`SELECT b.*, COUNT(c.id) AS card_count,
      COUNT(CASE WHEN ${openExpr} THEN 1 END) AS open_count
      FROM boards b LEFT JOIN cards c ON c.board_id = b.id AND c.is_archived = 0
      LEFT JOIN board_columns col ON col.id = c.column_id
      WHERE b.workspace_id = ? AND b.is_archived = 0 AND b.member_user_id IS NOT NULL
      GROUP BY b.id`, [workspace.id]),
    rows(assignments + `
      SELECT a.member, SUM(${openExpr}) AS open_count,
        SUM(${closedExpr}) AS done_count,
        SUM(${openExpr} AND ${startedExpr}) AS in_progress_count,
        SUM(${openExpr} AND c.priority = 'urgent') AS urgent_count
      FROM assigned a JOIN cards c ON a.id = c.id JOIN board_columns col ON col.id = c.column_id GROUP BY a.member`, [workspace.id, workspace.id]),
    rows(assignments + `, ranked AS (
      SELECT a.member, c.id, row_number() OVER (PARTITION BY a.member ORDER BY c.updated_at DESC, c.id DESC) AS rank
      FROM assigned a JOIN cards c ON c.id = a.id JOIN board_columns col ON col.id = c.column_id
      WHERE ${openExpr}
    ) SELECT c.id, c.board_id, c.column_id, c.sprint_id, c.parent_card_id, c.title, c.card_key, c.priority, c.card_type, c.position, c.revision,
        c.assignee_name, c.assignee_user_id, c.github_assignee, c.story_points, c.due_date, c.completed_at, c.github_repo, c.github_url,
        c.github_issue_number, c.github_pr_number, c.github_pr_url, c.github_pr_state, c.github_branch, c.updated_at,
        col.slug AS column_slug, col.name AS column_name, col.state_category AS column_state_category, b.name AS board_name, ranked.member
      FROM ranked JOIN cards c ON c.id = ranked.id JOIN board_columns col ON col.id = c.column_id
      JOIN boards b ON b.id = c.board_id WHERE rank > ? AND rank <= ? ORDER BY ranked.member, rank`,
    [workspace.id, workspace.id, offset, offset + 40]),
  ])
  const totalsByMember = new Map<number, any>(totals.map(t => [Number(t.member), t]))
  const boardByMember = new Map<number, any>(boards.map(b => [Number(b.member_user_id), b]))
  const cardsByMember = new Map<number, any[]>()
  for (const c of page) {
    const mid = Number(c.member)
    let list = cardsByMember.get(mid)
    if (!list) {
      list = []
      cardsByMember.set(mid, list)
    }
    list.push(c)
  }
  const members = roster.map((m) => {
    const mid = Number(m.user_id)
    const count = totalsByMember.get(mid)
    return {
      ...m,
      board: boardByMember.get(mid) ?? null,
      open_count: count?.open_count ?? 0,
      in_progress_count: count?.in_progress_count ?? 0,
      urgent_count: count?.urgent_count ?? 0,
      done_count: count?.done_count ?? 0,
      cards: cardsByMember.get(mid) ?? [],
      nextOffset: count?.open_count > offset + 40 ? offset + 40 : null,
    }
  })
  return jsonResponse({ team: context.activeTeam, members, created, existing, failed })
}

export async function transferBoard(request: any, move: boolean) {
  const user = await currentUser(request)
  if (!user)
    return jsonResponse({ error: 'Unauthorized' }, 401)
  const context = await resolveUserTeamContext(user.id, request)
  const team = context.activeTeam
  if (!team || !['admin', 'owner'].includes(team.role))
    return jsonResponse({ error: 'Only team administrators can accept a transfer.' }, 403)
  const target = await ensureUserWorkspace(user, request, context)
  const body = move ? await readJsonBody(request) : {}
  const transferred = await db.transaction(async () => {
    if (!await canManageWorkspace(user.id, target.id, user.selectedTeamId ?? team.id))
      return jsonResponse({ error: 'Team membership changed.' }, 403)
    const candidates = await rows(`SELECT b.id, b.name, COUNT(c.id) AS card_count,
      (b.github_repo_full_name IS NULL AND b.member_user_id IS NULL AND COUNT(c.github_issue_number) = 0
      AND COUNT(c.github_workspace_id) = 0 AND COUNT(c.github_repo_id) = 0 AND COUNT(c.github_push_id) = 0
      AND COUNT(c.github_repo) = 0 AND COUNT(c.github_issue_id) = 0
      AND NOT EXISTS (SELECT 1 FROM github_repos WHERE board_id = b.id)
      AND NOT EXISTS (SELECT 1 FROM boards other WHERE other.workspace_id = ? AND other.slug = b.slug)
      AND NOT EXISTS (SELECT 1 FROM deployment_cards dc JOIN cards linked ON linked.id = dc.card_id WHERE linked.board_id = b.id)) AS eligible
      FROM boards b JOIN workspaces w ON w.id = b.workspace_id LEFT JOIN cards c ON c.board_id = b.id
      WHERE w.owner_id = ? AND w.team_id IS NULL AND b.is_archived = 0 GROUP BY b.id`, [target.id, user.id])
    if (!move)
      return jsonResponse({ teamId: team.id, teamName: team.name, boards: candidates.map(b => ({ ...b, eligible: Boolean(b.eligible) })) })
    if (body.confirm !== true || body.teamId !== team.id || !candidates.some(b => b.id === body.boardId && b.eligible))
      return jsonResponse({ error: 'Review the destination and select an eligible personal board.' }, 409)
    const board = await first('UPDATE boards SET workspace_id = ? WHERE id = ? RETURNING id', [target.id, body.boardId])
    // Sever any cross-board parent or relation links so transferred boards never reference the old workspace.
    await db.unsafe(
      `UPDATE cards SET parent_card_id = NULL WHERE board_id = ? AND parent_card_id IS NOT NULL
       AND parent_card_id NOT IN (SELECT id FROM cards WHERE board_id = ?)`,
      [board.id, board.id],
    )
    await db.unsafe(
      `UPDATE cards SET parent_card_id = NULL WHERE board_id != ? AND parent_card_id IN (SELECT id FROM cards WHERE board_id = ?)`,
      [board.id, board.id],
    )
    await db.unsafe(
      `DELETE FROM card_relations
       WHERE (source_card_id IN (SELECT id FROM cards WHERE board_id = ?) AND target_card_id NOT IN (SELECT id FROM cards WHERE board_id = ?))
          OR (target_card_id IN (SELECT id FROM cards WHERE board_id = ?) AND source_card_id NOT IN (SELECT id FROM cards WHERE board_id = ?))`,
      [board.id, board.id, board.id, board.id],
    )
    await db.unsafe('UPDATE activity_logs SET workspace_id = ? WHERE board_id = ?', [target.id, board.id])
    await db.unsafe('UPDATE cards SET revision = revision + 1 WHERE board_id = ?', [board.id])
    return Number(board.id)
  })
  if (transferred instanceof Response)
    return transferred
  publishWorkspaceEvent({ type: 'board.updated', workspaceId: target.id, boardId: transferred, actorUserId: user.id, actorName: user.name })
  return jsonResponse({ ok: true })
}
