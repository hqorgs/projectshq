import { createHash } from 'node:crypto'

export const projectPattern = /^[a-z0-9][a-z0-9._-]{0,119}$/

export function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

export function integrationJson(value: unknown, status = 200): Response {
  return Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } })
}

export function previewUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048 || !URL.canParse(value))
    return null
  const url = new URL(value)
  return url.protocol === 'https:' && !url.username && !url.password ? url.href : null
}
