import { Action } from '@stacksjs/actions/runtime'
import { currentUser, findOwnedBoard, jsonResponse, readJsonBody } from '../../Support/access'
import { checkInput } from '../../Support/action-input'
import { first, invalid } from '../../Support/cards'
import { MAX_TEXT_FIELD, sanitizeLabelList } from '../../Support/input'
import { safeJsonArray } from '../../Support/presenters'

export default new Action({
  name: 'UpdateTemplateAction',
  description: 'PATCH /templates/:templateId',
  method: 'PATCH',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const tpl = await first('SELECT * FROM board_templates WHERE id = ?', [Number(request.params?.templateId)])
    if (!tpl || !await findOwnedBoard(user, tpl.board_id))
      return jsonResponse({ error: 'Template not found' }, 404)

    const body = await readJsonBody(request)
    const name = typeof body.name === 'string' && body.name.trim() ? body.name.trim().slice(0, 120) : tpl.name
    const titlePrefix = body.title_prefix === undefined ? tpl.title_prefix : (String(body.title_prefix ?? '').trim().slice(0, 80) || null)
    const description = typeof body.description === 'string' ? body.description.slice(0, MAX_TEXT_FIELD) : (tpl.description ?? '')
    const defaultPriority = ['urgent', 'high', 'medium', 'low'].includes(body.default_priority) ? body.default_priority : tpl.default_priority
    let defaultCardType = tpl.default_card_type
    if (body.default_card_type !== undefined && body.default_card_type !== null && body.default_card_type !== '') {
      const typeCheck = await checkInput<{ default_card_type: string }>({ default_card_type: body.default_card_type }, { default_card_type: 'CardType' })
      if (!typeCheck.ok)
        return invalid('default_card_type', typeCheck.message)
      defaultCardType = typeCheck.value.default_card_type
    }
    const labels = Array.isArray(body.labels) ? sanitizeLabelList(body.labels) : safeJsonArray(tpl.labels_json)
    const checklist = Array.isArray(body.checklist)
      ? body.checklist.map((s: any) => String(s || '').trim()).filter(Boolean).slice(0, 25)
      : safeJsonArray(tpl.checklist_json)
    const updated = await first(
      `UPDATE board_templates
          SET name = ?, title_prefix = ?, description = ?, default_priority = ?, default_card_type = ?,
              labels_json = ?, checklist_json = ?, updated_at = ?
        WHERE id = ? RETURNING *`,
      [name, titlePrefix, description, defaultPriority, defaultCardType, JSON.stringify(labels), JSON.stringify(checklist), new Date().toISOString(), tpl.id],
    )
    return jsonResponse({ template: { ...updated, labels, checklist } })
  },
})
