import { afterEach, beforeEach, expect, it } from 'bun:test'
import { createHmac, randomBytes } from 'node:crypto'
import { db } from '@stacksjs/database'
import { route } from '@stacksjs/router'
import { refreshDatabase } from '@stacksjs/testing/database'
import { mintPersonalAccessTokenByEmail } from '../../app/Commands/AuthToken'
import { ensureUserWorkspace } from '../../app/Support/access'
import '../../routes/hq'

const path = '/api/v1/projects/provision'
const admin = { id: 1, email: 'admin@example.test', name: 'Admin' }
const token = randomBytes(32).toString('hex')
const payload = { source: 'infrahq', teamId: 'team-hq-test', projectSlug: 'demo', domain: 'demo.example.test' }
const settings = {
  PROJECTSHQ_PROVISION_TOKEN: token,
  PROJECTSHQ_PROVISION_TEAM: payload.teamId,
  PROJECTSHQ_PROVISION_WORKSPACE: '',
  PROJECTSHQ_PROVISION_SIGNING_SECRET: '',
  APP_KEY: randomBytes(32).toString('hex'),
}
const original = new Map(Object.keys(settings).map(key => [key, process.env[key]]))

beforeEach(async () => {
  await refreshDatabase()
  await db.unsafe('INSERT INTO users (id,name,email,password) VALUES (1,?,?,?)', [admin.name, admin.email, 'unused'])
  await db.unsafe("INSERT INTO teams (id,name) VALUES (41,'Studio')")
  await db.unsafe("INSERT INTO team_members (team_id,user_id,role) VALUES (41,1,'owner')")
  const workspace = await ensureUserWorkspace(admin)
  Object.assign(process.env, settings, { PROJECTSHQ_PROVISION_WORKSPACE: workspace.slug })
})

afterEach(() => {
  for (const [key, value] of original) {
    if (value === undefined)
      delete process.env[key]
    else
      process.env[key] = value
  }
})

function request(url: string, bearer: string, method = 'POST', body?: string, extra: Record<string, string> = {}) {
  const headers = new Headers({ 'content-type': 'application/json', ...extra })
  if (bearer)
    headers.set('authorization', 'Bearer ' + bearer)
  return route.handleRequest(new Request('http://localhost' + url, { method, headers, body }))
}

function provision(body = JSON.stringify(payload), bearer = token, headers: Record<string, string> = {}) {
  return request(path, bearer, 'POST', body, headers)
}

it('requires the configured InfraHQ identity, workspace administrator and valid project', async () => {
  expect((await provision(undefined, '')).status).toBe(401)
  expect((await provision(undefined, 'wrong')).status).toBe(401)
  expect((await provision(JSON.stringify({ ...payload, teamId: 'other' }))).status).toBe(403)
  expect((await provision('{')).status).toBe(400)
  expect((await provision(undefined, token, { 'x-hq-signature-256': 'unconfigured' })).status).toBe(401)
  for (const projectSlug of ['', '../demo', ['demo'], undefined])
    expect((await provision(JSON.stringify({ ...payload, projectSlug }))).status).toBe(422)
  await db.unsafe("UPDATE team_members SET role = 'member'")
  expect((await provision()).status).toBe(403)
  delete process.env.PROJECTSHQ_PROVISION_TOKEN
  expect((await provision()).status).toBe(503)
  expect(await db.unsafe('SELECT id FROM integration_credentials')).toHaveLength(0)
})

it('deduplicates retries, issues usable scoped keys, and never revives revoked credentials', async () => {
  const responses = await Promise.all([provision(), provision()])
  expect(responses.map(r => r.status).sort()).toEqual([200, 201])
  const [created, retried] = await Promise.all(responses.map(r => r.json()))
  expect(created).toEqual(retried)
  expect(created).toMatchObject({ ok: true, projectSlug: 'demo', service: 'projectshq', deepLinkScheme: 'projectshq://' })
  expect(responses[0]!.headers.get('cache-control')).toBe('no-store')
  const { key, readKey } = created as { key: string, readKey: string }
  expect(key).not.toBe(readKey)
  const stored = await db.unsafe('SELECT * FROM integration_credentials')
  expect(stored).toHaveLength(2)
  expect(JSON.stringify(stored)).not.toContain(key)
  expect(JSON.stringify(stored)).not.toContain(readKey)
  expect((await request('/api/v1/usage', readKey, 'GET')).status).toBe(200)
  const deploy = '/api/v1/integrations/deployments'
  const event = { projectSlug: 'demo', deliveryId: 'one', environment: 'preview', status: 'live' }
  expect((await request(deploy, readKey, 'POST', JSON.stringify(event))).status).toBe(401)
  expect((await request(deploy, key, 'POST', JSON.stringify({ ...event, projectSlug: 'other' }))).status).toBe(422)
  expect((await request(deploy, key, 'POST', JSON.stringify(event))).status).toBe(201)
  const owner = await mintPersonalAccessTokenByEmail({ email: admin.email })
  expect((await request('/api/cli/credentials/demo', owner.access_token, 'DELETE')).status).toBe(200)
  expect((await provision()).status).toBe(409)
  expect((await request('/api/v1/usage', key, 'GET')).status).toBe(401)
  expect((await request('/api/v1/usage', readKey, 'GET')).status).toBe(401)
})

it('verifies timestamped signatures over the unmodified JSON when signing is configured', async () => {
  const secret = randomBytes(32).toString('hex')
  process.env.PROJECTSHQ_PROVISION_SIGNING_SECRET = secret
  const body = JSON.stringify(payload, null, 2)
  const now = Math.floor(Date.now() / 1000)
  function signed(timestamp: string) {
    const signature = createHmac('sha256', secret).update(timestamp + '.' + body).digest('hex')
    return { 'x-hq-timestamp': timestamp, 'x-hq-signature-256': 'sha256=' + signature }
  }
  const headers = signed(String(now))
  expect((await provision(body)).status).toBe(401)
  expect((await provision(body, token, { ...headers, 'x-hq-signature-256': 'é'.repeat(64) })).status).toBe(401)
  expect((await provision(body, token, signed(String(now - 301)))).status).toBe(401)
  expect((await provision(body, token, signed(String(now + 600)))).status).toBe(401)
  expect((await provision(body, token, signed('0' + now))).status).toBe(401)
  expect((await provision(body.trim() + ' ', token, headers)).status).toBe(401)
  expect((await provision(body, token, headers)).status).toBe(201)
  expect((await provision(body, token, headers)).status).toBe(200)
  expect(await db.unsafe('SELECT id FROM integration_credentials')).toHaveLength(2)
})

it('binds credentials to the configured workspace and the current authority of its owner', async () => {
  const other = await db.unsafe("INSERT INTO teams (name) VALUES ('Other') RETURNING id") as unknown as Array<{ id: number }>
  const team = other[0]!.id
  await db.unsafe("INSERT INTO team_members (team_id,user_id,role) VALUES (?,1,'owner')", [team])
  const workspace = await ensureUserWorkspace(admin, { headers: new Headers({ 'x-projectshq-team': String(team) }) })
  const response = await provision(undefined, token, { 'x-projectshq-team': String(team) })
  expect(response.status).toBe(201)
  const { key } = await response.json() as { key: string }
  expect(await db.unsafe('SELECT id FROM integration_credentials WHERE workspace_id = ?', [workspace.id])).toHaveLength(0)
  await db.unsafe("UPDATE team_members SET status = 'inactive' WHERE team_id = 41")
  expect((await request('/api/v1/usage', key, 'GET')).status).toBe(401)
  expect((await provision()).status).toBe(403)
})
