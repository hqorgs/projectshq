import { beforeEach, expect, it } from 'bun:test'
import { db } from '@stacksjs/database'
import { refreshDatabase } from '@stacksjs/testing/database'
import { ensureTeamMemberBoard, ensureUserWorkspace } from '../../app/Support/access'

const user = { id: 1, name: 'Alex', email: 'alex@example.test' }
beforeEach(async () => {
  await refreshDatabase()
  await db.unsafe("INSERT INTO users (id, name, email, password) VALUES (1, 'Alex', 'alex@example.test', 'unused'), (2, 'Alex', 'alex2@example.test', 'unused')")
})

it('gives different members named Alex different boards', async () => {
  const ws = await ensureUserWorkspace(user)
  const a = await ensureTeamMemberBoard(ws.id, { user_id: 1, name: 'Alex' })
  const b = await ensureTeamMemberBoard(ws.id, { user_id: 2, name: 'Alex' })
  expect(a.board.id).not.toBe(b.board.id)
})

it('can provision a member board again after archiving it', async () => {
  const ws = await ensureUserWorkspace(user)
  const member = { user_id: 1, name: 'Alex' }
  const a = await ensureTeamMemberBoard(ws.id, member)
  await db.unsafe('UPDATE boards SET is_archived = 1 WHERE id = ?', [a.board.id])
  const b = await ensureTeamMemberBoard(ws.id, member)
  expect(Boolean(b.board.is_archived)).toBe(false)
})

it('resolves the selected team when the owner belongs to two teams', async () => {
  for (const id of [1, 2]) {
    await db.unsafe("INSERT INTO teams (id,name) VALUES (?, 'Demo')", [id])
    await db.unsafe("INSERT INTO team_members (team_id, user_id, role) VALUES (?, 1, 'owner')", [id])
    const ws = await ensureUserWorkspace(user, { headers: new Headers({ cookie: 'active_team=' + id }) })
    expect(ws.team_id).toBe(id)
  }
})

it('creates a fresh personal workspace after leaving a team that adopted the old personal slug', async () => {
  const original = await ensureUserWorkspace(user)
  // Older releases attached an existing personal workspace to the first team.
  await db.unsafe("INSERT INTO teams (id,name) VALUES (1,'Legacy')")
  await db.unsafe('UPDATE workspaces SET team_id = 1 WHERE id = ?', [original.id])
  const personal = await ensureUserWorkspace(user)
  expect(personal.team_id).toBeNull()
  expect(personal.slug).not.toBe(original.slug)
  expect((await ensureUserWorkspace(user)).id).toBe(personal.id)
})

it('provisions configured team projects once without replacing manual or archived boards', async () => {
  const { default: projects } = await import('../../config/projects')
  const web = { name: 'Website', slug: 'website', keyPrefix: 'WEB' }
  projects.teams[81] = [web, { name: 'Mobile', slug: 'mobile', keyPrefix: 'APP' }]
  try {
    await db.unsafe("INSERT INTO teams (id,name) VALUES (81, 'Example')")
    await db.unsafe("INSERT INTO team_members (team_id, user_id, role) VALUES (81, 1, 'owner')")
    const ws = await ensureUserWorkspace(user)
    const list = () => db.unsafe('SELECT slug FROM boards WHERE workspace_id = ? AND is_archived = 0 ORDER BY position', [ws.id]).execute()
    expect(await list()).toEqual([{ slug: 'website' }, { slug: 'mobile' }])
    await db.unsafe("UPDATE boards SET is_archived = 1 WHERE slug = 'mobile'")
    projects.teams[81] = [web, { name: 'API', slug: 'api', keyPrefix: 'API' }]
    await ensureUserWorkspace(user)
    projects.teams[81] = [{ name: 'Mobile', slug: 'mobile', keyPrefix: 'APP' }]
    await ensureUserWorkspace(user)
    expect(await list()).toEqual([{ slug: 'website' }, { slug: 'api' }])
    expect(await db.unsafe('SELECT id FROM board_columns')).toHaveLength(15)
  }
  finally {
    delete projects.teams[81]
  }
})
