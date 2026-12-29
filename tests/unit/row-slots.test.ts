import { expect, test } from 'bun:test'
import { rowSlots } from '../../resources/shared/row-slots'

function placed(rows: ReturnType<typeof rowSlots>, list: number, ids: number[]): string[] {
  rows.place(list, ids)
  return ids.map(id => rows.key(list, id))
}

test('an item keeps its row while others come, go and move', () => {
  const rows = rowSlots()
  const [a, b, c] = placed(rows, 0, [1, 2, 3])
  expect(placed(rows, 0, [3, 1, 2])).toEqual([c!, a!, b!])
  expect(placed(rows, 0, [1, 3])).toEqual([a!, c!])
  expect([rows.size(0), rows.size(1)]).toEqual([2, 0])
})

test('new items take over the rows of the ones that left, in the order they were drawn', () => {
  const rows = rowSlots()
  const first = placed(rows, 0, [1, 2, 3])
  expect(placed(rows, 0, [10, 11])).toEqual(first.slice(0, 2))
  expect(placed(rows, 0, [20, 21, 22, 23]).slice(0, 2)).toEqual(first.slice(0, 2))
})

test('no two items share a row', () => {
  const rows = rowSlots()
  for (const ids of [[1, 2, 3], [3, 4], [5, 3, 6, 7], [], [8, 9, 10, 11, 12], [12, 1, 9]])
    expect(new Set(placed(rows, 0, ids)).size).toBe(ids.length)
  expect(placed(rows, 0, [1])[0]).not.toBe(placed(rows, 1, [1])[0])
})
