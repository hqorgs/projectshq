import { Action } from '@stacksjs/actions'
import {
  isSameOrigin,
  isThemeId,
  parseCookieHeader,
  resolveThemeIds,
  safeThemeRedirect,
  THEME_COOKIES,
  themeCookie,
  themeCss,
  themeMetaColors,
} from '../../Support/web-theme'

/**
 * Persist a Rex theme selection for one color scheme (`light` or `dark`) in a
 * cookie so every page renders the chosen palette before first paint.
 *
 * Accepts both JSON fetches from the interactive dashboard Appearance modal
 * (returning the updated CSS so the live session re-themes without losing
 * unsaved drafts) and plain HTML form POSTs (answering with a 303 redirect).
 */
export default new Action({
  name: 'SaveThemeAction',
  description: 'Save the light or dark Rex theme for the ProjectsHQ web app',
  method: 'POST',
  apiResponse: false,

  async handle(request: any) {
    if (!isSameOrigin(request))
      return new Response(JSON.stringify({ error: 'Forbidden' }), { status: 403, headers: { 'Content-Type': 'application/json' } })

    const body = (request?.jsonBody && typeof request.jsonBody === 'object') ? request.jsonBody as Record<string, unknown> : null
    const readField = (key: string): string => {
      if (body && body[key] != null)
        return String(body[key])
      if (typeof request?.get === 'function') {
        const val = request.get(key)
        if (val != null)
          return String(val)
      }
      return ''
    }

    const scheme = readField('scheme').trim()
    const id = readField('theme').trim()
    if ((scheme !== 'light' && scheme !== 'dark') || !isThemeId(scheme, id)) {
      return new Response(JSON.stringify({ error: 'Unknown theme' }), {
        status: 422,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    const proto = request.headers?.get?.('x-forwarded-proto')
      || (request.url ? new URL(request.url).protocol.replace(':', '') : 'http')
    const setCookie = themeCookie(scheme, id, proto === 'https')

    const accept = String(request.headers?.get?.('accept') || '')
    const contentType = String(request.headers?.get?.('content-type') || '')
    const wantsJson = accept.includes('application/json') || contentType.includes('application/json')

    if (wantsJson) {
      const existing = parseCookieHeader(request.headers?.get?.('cookie'))
      const nextCookies = { ...existing, [THEME_COOKIES[scheme]]: id }
      const ids = resolveThemeIds(nextCookies)
      return new Response(JSON.stringify({
        ok: true,
        scheme,
        theme: id,
        ids,
        css: themeCss(ids),
        metaColors: themeMetaColors(nextCookies),
      }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Set-Cookie': setCookie,
        },
      })
    }

    return new Response(null, {
      status: 303,
      headers: {
        'Location': safeThemeRedirect(readField('redirect'), '/dashboard'),
        'Set-Cookie': setCookie,
      },
    })
  },
})
