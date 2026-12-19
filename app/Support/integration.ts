import { createHash } from 'node:crypto'

export const projectPattern = /^[a-z0-9][a-z0-9._-]{0,119}$/

export function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

export function integrationJson(value: unknown, status = 200): Response {
  return Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } })
}
