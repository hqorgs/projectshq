import { beforeEach, expect, it, spyOn } from 'bun:test'
import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'
import { refreshDatabase } from '@stacksjs/testing/database'
import { sweepExpiredRows } from '../../app/Support/maintenance'

beforeEach(async () => {
  await refreshDatabase()
})

it('still ends snoozes when an earlier cleanup step fails', async () => {
  await db.unsafe('INSERT INTO users (id, name, email, password) VALUES (1, \'Alex\', \'sweep@example.test\', \'unused\')')
  const { ensureUserWorkspace } = await import('../../app/Support/access')
  const workspace = await ensureUserWorkspace({ id: 1, name: 'Alex', email: 'sweep@example.test' })
  const [column] = await db.unsafe('SELECT c.id, c.board_id FROM board_columns c JOIN boards b ON b.id = c.board_id WHERE b.workspace_id = ? LIMIT 1', [workspace.id]) as unknown as Array<{ id: number, board_id: number }>
  const snooze = (key: string, until: string) => db.unsafe('INSERT INTO cards (board_id, column_id, card_key, title, position, snoozed_until) VALUES (?, ?, ?, ?, 0, ?)', [column!.board_id, column!.id, key, key, until])
  await snooze('SWEEP-1', '2020-01-01T00:00:00.000Z')
  await snooze('SWEEP-2', '2999-01-01T00:00:00.000Z')
  await db.unsafe('ALTER TABLE magic_link_tokens RENAME TO magic_link_tokens_away')
  const logged = spyOn(log, 'error').mockImplementation((() => {}) as any)
  try {
    await sweepExpiredRows()
    expect(logged).toHaveBeenCalledTimes(1)
  }
  finally {
    logged.mockRestore()
    await db.unsafe('ALTER TABLE magic_link_tokens_away RENAME TO magic_link_tokens')
  }
  expect(await db.unsafe('SELECT card_key, snoozed_until FROM cards WHERE card_key LIKE \'SWEEP-%\' ORDER BY card_key') as unknown).toEqual([
    { card_key: 'SWEEP-1', snoozed_until: null },
    { card_key: 'SWEEP-2', snoozed_until: '2999-01-01T00:00:00.000Z' },
  ])
})

it('sends workspace webhooks for syncs the scheduler runs', async () => {
  const events = await import('../../app/Support/events')
  const { dispatchWorkspaceWebhooks } = await import('../../app/Support/webhooks')
  const fanout = spyOn(events, 'setWorkspaceWebhookFanout')
  try {
    (await import('../../app/Scheduler')).default()
    expect(fanout).toHaveBeenCalledWith(dispatchWorkspaceWebhooks)
  }
  finally {
    fanout.mockRestore()
  }
})
