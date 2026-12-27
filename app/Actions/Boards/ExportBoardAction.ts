import { Action } from '@stacksjs/actions/runtime'
import { currentUser, findOwnedBoard, jsonResponse } from '../../Support/access'
import { rows } from '../../Support/cards'
import { csvCell, safeDownloadSlug } from '../../Support/csv'
import { safeJsonArray } from '../../Support/presenters'

export default new Action({
  name: 'ExportBoardAction',
  description: 'GET /boards/:boardId/export',
  method: 'GET',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const board = await findOwnedBoard(user, Number(request.params?.boardId))
    if (!board)
      return jsonResponse({ error: 'Board not found' }, 404)

    const format = (new URL(request.url, 'http://localhost').searchParams.get('format') || 'csv').toLowerCase()
    const [cols, cardRows, sprintRows] = await Promise.all([
      rows<any>('SELECT id, name FROM board_columns WHERE board_id = ?', [board.id]),
      rows<any>('SELECT * FROM cards WHERE board_id = ? AND is_archived = 0 ORDER BY position ASC, id ASC', [board.id]),
      rows<any>('SELECT id, name FROM sprints WHERE board_id = ?', [board.id]),
    ])
    const colName = new Map<number, string>(cols.map(c => [Number(c.id), String(c.name)]))
    const sprintName = new Map<number, string>(sprintRows.map(s => [Number(s.id), String(s.name)]))
    const formatLabels = (raw: unknown): string => {
      if (!raw || raw === '[]')
        return ''
      return safeJsonArray(raw).map((l: any) => l?.name || l).filter(Boolean).join('; ')
    }

    if (format === 'json') {
      const issues = cardRows.map(c => ({
        card_key: c.card_key,
        title: c.title,
        description: c.description || '',
        status: colName.get(Number(c.column_id)) || '',
        priority: c.priority,
        type: c.card_type,
        assignee: c.assignee_name || '',
        cycle: c.sprint_id ? (sprintName.get(Number(c.sprint_id)) || '') : '',
        points: c.story_points ?? '',
        due_date: c.due_date || '',
        labels: formatLabels(c.labels_json),
        github_issue: c.github_issue_number ? `#${c.github_issue_number}` : '',
        created_at: c.created_at || '',
      }))
      return jsonResponse({ board: { id: board.id, name: board.name, key_prefix: board.key_prefix }, issues })
    }

    if (format === 'md' || format === 'markdown') {
      const lines = [`# ${board.name} (${board.key_prefix})`, '']
      for (const c of cardRows) {
        const status = colName.get(Number(c.column_id)) || ''
        lines.push(`- **${c.card_key}** [${status}] (${c.priority}) ${c.title}${c.assignee_name ? ` - @${c.assignee_name}` : ''}`)
      }
      return new Response(`${lines.join('\n')}\n`, {
        headers: {
          'Content-Type': 'text/markdown; charset=utf-8',
          'Content-Disposition': `attachment; filename="${safeDownloadSlug(board.slug)}-issues.md"`,
        },
      })
    }

    const csvLines: string[] = ['ID,Title,Description,Status,Priority,Type,Assignee,Cycle,Estimate,Due Date,Labels,GitHub,Created']
    for (const c of cardRows) {
      const status = colName.get(Number(c.column_id)) || ''
      const cycle = c.sprint_id ? (sprintName.get(Number(c.sprint_id)) || '') : ''
      const gh = c.github_issue_number ? `#${c.github_issue_number}` : ''
      csvLines.push([
        c.card_key, c.title, c.description || '', status, c.priority, c.card_type,
        c.assignee_name || '', cycle, c.story_points ?? '', c.due_date || '',
        formatLabels(c.labels_json), gh, c.created_at || '',
      ].map(csvCell).join(','))
    }
    return new Response(`${csvLines.join('\n')}\n`, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${safeDownloadSlug(board.slug)}-issues.csv"`,
      },
    })
  },
})
