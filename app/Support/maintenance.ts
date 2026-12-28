import { db } from '@stacksjs/database'
import { log } from '@stacksjs/logging'

/** Clear what has expired. Each step stands alone, so one that fails does not hold up the rest. */
export async function sweepExpiredRows(at: Date = new Date()): Promise<void> {
  const now = at.toISOString()
  const monthAgo = new Date(at.getTime() - 30 * 86400_000).toISOString()
  const steps: Array<[sql: string, before: string]> = [
    ['DELETE FROM github_webhook_deliveries WHERE received_at < ?', monthAgo],
    ['DELETE FROM workspace_webhook_deliveries WHERE delivered_at < ?', monthAgo],
    ['DELETE FROM magic_link_tokens WHERE expires_at < ?', now],
    ['UPDATE cards SET snoozed_until = NULL WHERE snoozed_until IS NOT NULL AND snoozed_until <= ?', now],
    ['UPDATE inbox_item_states SET snoozed_until = NULL WHERE snoozed_until IS NOT NULL AND snoozed_until <= ?', now],
  ]
  for (const [sql, before] of steps) {
    try {
      await db.unsafe(sql, [before])
    }
    catch (error) {
      log.error(`Maintenance step failed: ${sql}`, error)
    }
  }
}
