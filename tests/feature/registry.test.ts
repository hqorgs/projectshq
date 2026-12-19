import { expect, it } from 'bun:test'
import { route } from '@stacksjs/router'
import { refreshDatabase } from '@stacksjs/testing/database'

it('registers the public HQ endpoints alongside the authenticated ProjectsHQ API', async () => {
  await refreshDatabase()
  await route.importRoutes()
  const summary = await route.handleRequest(new Request('http://localhost/api/v1/summary'))
  expect(summary.status).toBe(200)
  expect(await summary.json()).toMatchObject({ service: 'projectshq', status: 'ok' })
  const workspace = await route.handleRequest(new Request('http://localhost/api/workspace'))
  expect(workspace.status).toBe(401)
  const provision = await route.handleRequest(new Request('http://localhost/api/v1/projects/provision', { method: 'POST' }))
  expect(provision.status).toBe(401)
  const deliveries = await route.handleRequest(new Request('http://localhost/api/v1/integrations/deployments', { method: 'POST' }))
  expect(deliveries.status).toBe(401)
})
