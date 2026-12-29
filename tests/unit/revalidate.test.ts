import { afterEach, describe, expect, it } from 'bun:test'
import { apiJson } from '../../resources/functions/projectshq-api'
import { loadBoardPages } from '../../resources/shared/board'
import { coalesce, KeptAnswers, sameList } from '../../resources/shared/revalidate'

const originalFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = originalFetch
})

const board = { id: 1, name: 'Web', key_prefix: 'WEB' } as any
const card = (id: number) => ({ id, board_id: 1, card_key: `WEB-${id}` }) as any
function pageOf(count: number, offset: number, total?: number) {
  const cards = Array.from({ length: Math.min(250, count - offset) }, (_, i) => card(offset + i + 1))
  return { board, columns: [], sprints: [], cards, nextOffset: offset + 250 < count ? offset + 250 : null, ...(total === undefined ? {} : { total }) }
}
const offsetOf = (url: string) => Number(new URL(url, 'http://x').searchParams.get('offset'))

describe('board pages', () => {
  it('reads the rest of a counted board side by side and keeps the order', async () => {
    let open = 0
    let most = 0
    const reads: number[] = []
    const result = await loadBoardPages(1, async (url) => {
      const offset = offsetOf(url)
      reads.push(offset)
      most = Math.max(most, ++open)
      await Bun.sleep(offset === 250 ? 8 : 1)
      open--
      return pageOf(1087, offset, offset ? undefined : 1087)
    })
    expect(reads.toSorted((a, b) => a - b)).toEqual([0, 250, 500, 750, 1000])
    expect(most).toBe(4)
    expect(result.cards.map(c => c.id)).toEqual(Array.from({ length: 1087 }, (_, i) => i + 1))
    expect(result.nextOffset).toBeNull()
  })

  it('reads one page at a time from a server that does not count', async () => {
    const reads: number[] = []
    const result = await loadBoardPages(1, async (url) => {
      reads.push(offsetOf(url))
      return pageOf(600, offsetOf(url))
    })
    expect(reads).toEqual([0, 250, 500])
    expect(result.cards.length).toBe(600)
  })

  it('gives the same board back while every page is unchanged', async () => {
    const pages = [pageOf(300, 0, 300), pageOf(300, 250)]
    const read = async (url: string) => pages[offsetOf(url) / 250]!
    const first = await loadBoardPages(1, read)
    expect(await loadBoardPages(1, read)).toBe(first)
    pages[1] = pageOf(300, 250)
    expect(await loadBoardPages(1, read)).not.toBe(first)
  })

  it('refuses a board that changed between pages', async () => {
    const read = async (url: string) => offsetOf(url) ? { ...pageOf(300, 250), cards: [card(1)] } : pageOf(300, 0, 300)
    expect(loadBoardPages(1, read)).rejects.toThrow('Board changed during loading')
  })
})

describe('unchanged answers', () => {
  it('sends the tag back and returns the very same data on a 304', async () => {
    const sent: Array<string | null> = []
    let version = 1
    globalThis.fetch = (async (_url: string, init: RequestInit) => {
      const tag = new Headers(init.headers).get('If-None-Match')
      sent.push(tag)
      expect(init.cache).toBe('no-store')
      const etag = `W/"${version}"`
      return tag === etag ? new Response(null, { status: 304 }) : Response.json({ version }, { headers: { etag } })
    }) as unknown as typeof fetch
    const first = await apiJson('/api/kept')
    expect(await apiJson('/api/kept')).toBe(first)
    version = 2
    expect(await apiJson('/api/kept')).toEqual({ version: 2 })
    // Another team's answer is never reused.
    await apiJson('/api/kept', { headers: { 'X-ProjectsHQ-Team': '7' } })
    expect(sent).toEqual([null, 'W/"1"', 'W/"1"', null])
  })

  it('keeps a bounded number and forgets a signed-out account', () => {
    const kept = new KeptAnswers()
    for (let i = 0; i < 130; i++)
      kept.keep(`a ${i}`, 'tag', i)
    expect(kept.get('a 0')).toBeUndefined()
    expect(kept.get('a 129')?.data).toBe(129)
    kept.keep('b 1', 'tag', 1)
    kept.forget('a ')
    expect(kept.get('a 129')).toBeUndefined()
    expect(kept.get('b 1')?.data).toBe(1)
  })

  it('keeps the list on screen when its items are the same', () => {
    const items = [{}, {}]
    expect(sameList(items, [...items])).toBe(items)
    expect(sameList(items, [items[0]!, {}])).not.toBe(items)
  })
})

describe('coalesce', () => {
  it('runs once after a burst and hands over all of it', async () => {
    const runs: number[][] = []
    const live = coalesce<number>(burst => runs.push(burst), 10, 1000)
    live.push(1)
    live.push(2)
    await Bun.sleep(40)
    expect(runs).toEqual([[1, 2]])
    live.push(3)
    live.cancel()
    await Bun.sleep(30)
    expect(runs.length).toBe(1)
  })

  it('does not wait for a stream that never goes quiet', async () => {
    let runs = 0
    const live = coalesce<number>(() => runs++, 40, 80)
    for (let i = 0; i < 20; i++) {
      live.push(i)
      await Bun.sleep(10)
    }
    live.cancel()
    expect(runs).toBeGreaterThanOrEqual(1)
  })
})
