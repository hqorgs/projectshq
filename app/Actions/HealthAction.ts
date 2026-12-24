import { Action } from '@stacksjs/actions/runtime'
import { db } from '@stacksjs/database'
import process from 'node:process'

export default new Action({
  name: 'HealthAction',
  description: 'GET /health',
  method: 'GET',

  async handle(request) {
    const deep = ['1', 'true'].includes(new URL(request.url, 'http://localhost').searchParams.get('deep') || '')
    const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }

    try {
      await db.unsafe('SELECT 1 AS ok')
    }
    catch {
      return new Response(JSON.stringify({ ok: false, error: 'db_unavailable' }), { status: 503, headers })
    }

    if (deep) {
      try {
        await db.unsafe('SELECT COUNT(*) AS n FROM cards_fts')
      }
      catch {
        return new Response(JSON.stringify({ ok: false, error: 'fts_unavailable' }), { status: 503, headers })
      }

      const isProd = process.env.APP_ENV === 'production' || process.env.NODE_ENV === 'production'
      if (isProd && !(process.env.APP_KEY || '').trim())
        return new Response(JSON.stringify({ ok: false, error: 'app_key_missing' }), { status: 503, headers })
    }

    return new Response(JSON.stringify({
      ok: true,
      service: 'projectshq',
      database: 'sqlite',
      deep,
      timestamp: new Date().toISOString(),
    }), { status: 200, headers })
  },
})
