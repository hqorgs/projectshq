import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import { currentUser, findOwnedBoard, jsonResponse } from '../../Support/access'
import { first } from '../../Support/cards'

export default new Action({
  name: 'DeleteTemplateAction',
  description: 'DELETE /templates/:templateId',
  method: 'DELETE',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const tpl = await first('SELECT * FROM board_templates WHERE id = ?', [Number(request.params?.templateId)])
    if (!tpl || !await findOwnedBoard(user, tpl.board_id))
      return jsonResponse({ error: 'Template not found' }, 404)

    await db.unsafe('DELETE FROM board_templates WHERE id = ?', [tpl.id])
    return jsonResponse({ ok: true, id: tpl.id })
  },
})
