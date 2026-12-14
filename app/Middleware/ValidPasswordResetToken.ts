import { normalizeAuthEmail, passwordResets } from '@stacksjs/auth'
import { Middleware } from '@stacksjs/router'

function redirectToLogin(location: string): Response {
  return new Response(null, {
    status: 302,
    headers: {
      'Location': location,
      'Cache-Control': 'no-store',
    },
  })
}

/**
 * Server-side gate for `/reset-password` (and `/password/reset/:token`).
 *
 * Throws a 302 redirect Response before any reset-password HTML DOM is
 * rendered when the request lacks a currently valid reset token and email.
 */
export default new Middleware({
  name: 'reset-token',
  priority: 1,

  async handle(request) {
    const rawUrl = typeof request?.url === 'string' ? request.url : ''
    if (!rawUrl)
      throw redirectToLogin('/login')

    let url: URL
    try {
      url = new URL(rawUrl, 'http://localhost')
    }
    catch {
      throw redirectToLogin('/login')
    }

    const pathMatch = /^\/(?:[a-z]{2}\/)?password\/reset\/([^/]+)\/?$/i.exec(url.pathname)
    const pathToken = pathMatch?.[1] ? decodeURIComponent(pathMatch[1]).trim() : ''
    const token = (pathToken || url.searchParams.get('token') || '').trim()
    const email = normalizeAuthEmail(url.searchParams.get('email') || '')

    if (!token || !email)
      throw redirectToLogin('/login')

    let valid = false
    try {
      valid = await passwordResets(email).verifyToken(token)
    }
    catch {
      valid = false
    }

    if (!valid)
      throw redirectToLogin('/login?error=reset_expired')
  },
})
