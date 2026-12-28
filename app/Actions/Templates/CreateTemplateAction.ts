import { Action } from '@stacksjs/actions/runtime'
import { currentUser, findOwnedBoard, jsonResponse, readJsonBody } from '../../Support/access'
import { checkInput } from '../../Support/action-input'
import { first, invalid } from '../../Support/cards'
import { MAX_TEXT_FIELD, sanitizeLabelList } from '../../Support/input'

export default new Action({
  name: 'CreateTemplateAction',
  description: 'POST /boards/:boardId/templates',
  method: 'POST',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const board = await findOwnedBoard(user, Number(request.params?.boardId))
    if (!board)
      return jsonResponse({ error: 'Board not found' }, 404)

    const body = await readJsonBody(request)
    const name = String(body.name || '').trim().slice(0, 120)
    if (!name)
      return invalid('name', 'Template name is required.')

    const titlePrefix = typeof body.title_prefix === 'string' ? body.title_prefix.trim().slice(0, 80) || null : null
    const description = typeof body.description === 'string' ? body.description.slice(0, MAX_TEXT_FIELD) : ''
    const defaultPriority = ['urgent', 'high', 'medium', 'low'].includes(body.default_priority) ? body.default_priority : 'medium'
    let defaultCardType = 'task'
    if (body.default_card_type !== undefined && body.default_card_type !== null && body.default_card_type !== '') {
      const typeCheck = await checkInput<{ default_card_type: string }>({ default_card_type: body.default_card_type }, { default_card_type: 'CardType' })
      if (!typeCheck.ok)
        return invalid('default_card_type', typeCheck.message)
      defaultCardType = typeCheck.value.default_card_type
    }
    const labels = sanitizeLabelList(body.labels)
    const checklist = Array.isArray(body.checklist) ? body.checklist.map((s: any) => String(s || '').trim()).filter(Boolean).slice(0, 25) : []
    const now = new Date().toISOString()
    const template = await first(
      `INSERT INTO board_templates (board_id, name, title_prefix, description, default_priority, default_card_type, labels_json, checklist_json, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
      [board.id, name, titlePrefix, description, defaultPriority, defaultCardType, JSON.stringify(labels), JSON.stringify(checklist), user.id, now, now],
    )
    return jsonResponse({ template: { ...template, labels, checklist } }, 201)
  },
})
