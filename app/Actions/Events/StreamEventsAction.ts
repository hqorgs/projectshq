import { Action } from '@stacksjs/actions/runtime'
import { currentUser, ensureUserWorkspace, jsonResponse } from '../../Support/access'
import { acquireUserStreamSlot, getWorkspaceEventsSince, hasStreamGap, latestEventId, registerStreamCloser, releaseUserStreamSlot, subscribeWorkspaceEvents } from '../../Support/events'

// The server closes a connection that says nothing for 10 seconds, so speak up well before that.
const KEEP_ALIVE_MS = 5_000

export default new Action({
  name: 'StreamEventsAction',
  description: 'GET /events/stream',
  method: 'GET',

  async handle(request) {
    const user = await currentUser(request)
    if (!user)
      return jsonResponse({ error: 'Unauthorized' }, 401)

    const workspace = await ensureUserWorkspace(user, request)
    if (!acquireUserStreamSlot(user.id, 5))
      return jsonResponse({ error: 'Too many concurrent event streams.' }, 429)

    const url = new URL(request.url, 'http://localhost')
    const rawLastId = request.headers?.get?.('last-event-id') || url.searchParams.get('lastEventId') || ''
    const lastEventId = Number(rawLastId)
    const encoder = new TextEncoder()
    let cleanup: (() => void) | null = null
    let released = false
    const releaseSlot = () => {
      if (!released) {
        released = true
        releaseUserStreamSlot(user.id)
      }
    }

    try {
      const stream = new ReadableStream({
        start(controller) {
          let unregisterCloser: (() => void) | null = null
          const send = (chunk: string) => {
            try {
              controller.enqueue(encoder.encode(chunk))
            }
            catch {
              cleanup?.()
            }
          }
          // A new stream says where it starts, so a client that reconnects before any event still notices what it missed.
          const resuming = Number.isFinite(lastEventId) && lastEventId > 0
          send(`retry: 3000\n${resuming ? '' : `id: ${latestEventId()}\n`}event: connected\ndata: ${JSON.stringify({ workspaceId: workspace.id, userId: user.id })}\n\n`)

          if (hasStreamGap(workspace.id, lastEventId)) {
            // Naming no board or card makes every client load what it shows again, older apps included.
            const id = latestEventId()
            send(`id: ${id}\nevent: board.updated\ndata: ${JSON.stringify({ id, type: 'board.updated', workspaceId: workspace.id, at: new Date().toISOString() })}\n\n`)
          }
          else if (resuming) {
            for (const missed of getWorkspaceEventsSince(workspace.id, lastEventId))
              send(`id: ${missed.id}\nevent: ${missed.type}\ndata: ${JSON.stringify(missed)}\n\n`)
          }

          const unsub = subscribeWorkspaceEvents(workspace.id, (evt) => {
            send(`id: ${evt.id}\nevent: ${evt.type}\ndata: ${JSON.stringify(evt)}\n\n`)
          })

          const ping = setInterval(() => send(': ping\n\n'), KEEP_ALIVE_MS)
          cleanup = () => {
            clearInterval(ping)
            unsub()
            unregisterCloser?.()
            unregisterCloser = null
            releaseSlot()
          }
          unregisterCloser = registerStreamCloser(() => {
            cleanup?.()
            try { controller.close() } catch {}
          }, workspace.id, user.id)

          if (request?.signal) {
            request.signal.addEventListener('abort', () => {
              cleanup?.()
              try { controller.close() } catch {}
            })
          }
        },
        cancel() {
          cleanup?.()
        },
      })
      return new Response(stream, {
        headers: {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache, no-transform',
          'Connection': 'keep-alive',
          'X-Accel-Buffering': 'no',
        },
      })
    }
    catch (err) {
      releaseSlot()
      throw err
    }
  },
})
