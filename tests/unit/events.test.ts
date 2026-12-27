import { expect, it } from 'bun:test'
import { getWorkspaceEventsSince, hasStreamGap, latestEventId, publishWorkspaceEvent } from '../../app/Support/events'

const publish = (workspaceId: number, count = 1) => {
  for (let i = 0; i < count; i++)
    publishWorkspaceEvent({ type: 'card.updated', workspaceId, cardId: i })
}

it('replays what a client missed and has no gap to report', () => {
  const start = latestEventId()
  expect(hasStreamGap(71, start)).toBe(false)
  publish(71, 3)
  expect(hasStreamGap(71, start)).toBe(false)
  expect(getWorkspaceEventsSince(71, start)).toHaveLength(3)
})

it('notices an ID from before a restart, however many events have passed since', () => {
  publish(72, 50)
  expect(hasStreamGap(72, 5)).toBe(true)
  expect(hasStreamGap(72, latestEventId() + 1)).toBe(true)
  expect(hasStreamGap(72, 0)).toBe(false)
})

it('notices when more events passed than it keeps, for that workspace only', () => {
  publish(73)
  const seen = latestEventId()
  publish(73, 200)
  expect(hasStreamGap(73, seen)).toBe(false)
  publish(73, 1)
  expect(hasStreamGap(73, seen)).toBe(true)
  expect(hasStreamGap(74, seen)).toBe(false)
})
