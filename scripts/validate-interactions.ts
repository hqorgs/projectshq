/**
 * Interaction contract, measured in a real browser.
 *
 * Loads every route through the production serve path (`buddy serve`, or
 * BASE_URL when set) in headless Chrome, in light and in dark, and walks every
 * visible link and control. For each one it reads what the browser actually
 * computed rather than what a stylesheet says:
 *
 *   - transition   colour and fill ease over 150ms ease-in-out, the shared
 *                  --t-interactive timing. Crosswind's ease-in-out utility is
 *                  Tailwind's cubic-bezier(0.4, 0, 0.2, 1), so that passes too
 *   - hover        :hover forced through DevTools changes something visible on
 *                  the element or its first descendants
 *   - ghost        a hover that only swaps border-color reads as a snap, not a
 *                  state, so it is reported on its own
 *   - focus        :focus-visible forced draws an outline or a ring, and an
 *                  outline reaches 3:1 against the background behind it
 *   - disabled     a disabled control does not lift or change on hover
 *
 * Elements are grouped by tag and class list, so a table of fifty identical row
 * links is one line. Exit code 1 when any group fails, and when a route shows no
 * control at all: an empty page measures nothing and would pass silently.
 *
 * Why the serve path and not dist/: production runs `buddy serve` on the
 * source, and pages only the server renders ship from the static build as an
 * inert template and an empty body.
 *
 * Without BASE_URL and COOKIE, this script creates a throwaway SQLite database
 * in the OS temp directory, seeds a throwaway user and team, mints a session
 * cookie, boots `buddy serve` against that throwaway DB, and walks both public
 * marketing/auth/error routes and signed-in dashboard views. The user's local
 * database is never touched.
 *
 *   bun run interactions:validate
 *   BASE_URL=http://127.0.0.1:3000 COOKIE='auth-token=...' ROUTES=/,/dashboard bun scripts/validate-interactions.ts
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'

/** Public pages measured without a session cookie. */
const PUBLIC_ROUTES = [
  '/',
  '/features',
  '/features/boards',
  '/features/github-sync',
  '/use-cases',
  '/use-cases/engineering-teams',
  '/compare',
  '/compare/linear',
  '/login',
  '/register',
  '/forgot-password',
  '/404',
]

/** Signed-in dashboard views clicked in-app after authenticating on /dashboard. */
const DASHBOARD_VIEWS: Array<{ label: string, nav?: string, action?: string }> = [
  { label: '/dashboard (Board)', nav: 'Board' },
  { label: '/dashboard (List)', nav: 'List' },
  { label: '/dashboard (Overview)', nav: 'Overview' },
  { label: '/dashboard (Inbox)', nav: 'Inbox' },
  { label: '/dashboard (Triage)', nav: 'Triage' },
  { label: '/dashboard (My Issues)', nav: 'My Issues' },
  { label: '/dashboard (Cycles)', nav: 'Cycles' },
  { label: '/dashboard (Roadmap)', nav: 'Roadmap' },
  { label: '/dashboard (Team)', nav: 'Team' },
  { label: '/dashboard (GitHub Sync)', nav: 'GitHub Sync' },
  { label: '/dashboard (Card Drawer)', nav: 'Board', action: `document.querySelector('[data-card-id]')?.click()` },
  { label: '/dashboard (Appearance)', action: `document.querySelector('button[aria-label="Close issue drawer"], button[aria-label="Close"]')?.click(); document.querySelector('button[aria-label="Appearance and themes"]')?.click()` },
]

const CUSTOM_ROUTES = process.env.ROUTES
  ? process.env.ROUTES.split(',').map(route => route.trim()).filter(Boolean)
  : null
const THEMES = ['light', 'dark'] as const
const VERBOSE = process.argv.includes('--verbose')

interface Group {
  key: string
  count: number
  sample: string
  transition: string
  timings: Set<string>
  hoverChange: string[]
  focus: boolean
  disabled: boolean
  current: boolean
  label: boolean
  ring?: { ratio: number, ring: string, back: string }
}

interface Pending {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? { ...value } : {}
}

class Cdp {
  private id = 0
  private pending = new Map<number, Pending>()

  constructor(private socket: WebSocket) {
    socket.addEventListener('message', (event) => {
      const message = asRecord(JSON.parse(String(event.data)))
      const pending = this.pending.get(Number(message.id))
      if (!pending) return
      this.pending.delete(Number(message.id))
      if (message.error) pending.reject(new Error(String(asRecord(message.error).message)))
      else pending.resolve(message.result)
    })
  }

  send(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    const id = ++this.id
    return new Promise((resolvePromise, reject) => {
      this.pending.set(id, { resolve: resolvePromise, reject })
      this.socket.send(JSON.stringify({ id, method, params }))
    })
  }

  async evaluate<T>(expression: string): Promise<T> {
    const result = asRecord(await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }))
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails))
    return asRecord(result.result).value as T
  }
}

function chromePath(): string {
  const found = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
  ].find(candidate => candidate && existsSync(candidate))
  if (!found) throw new Error('Chrome was not found. Set CHROME_PATH.')
  return found
}

// Tags every visible control and returns its index, signature and transition.
const COLLECT = `(() => {
  document.querySelectorAll('[data-ix]').forEach(el => el.removeAttribute('data-ix'))
  const selector = 'a[href], button, summary, [role="button"], [role="tab"], input[type="submit"], input[type="button"]'
  const out = []
  let n = 0
  // A label that drives a hidden radio or checkbox is a control in its own
  // right (the homepage's tabs and its pause button are labels).
  const labels = [...document.querySelectorAll('label')].filter(l => getComputedStyle(l).cursor === 'pointer' && !l.closest(selector))
  for (const el of [...document.querySelectorAll(selector), ...labels]) {
    if (el.closest('[aria-hidden="true"], [hidden], template, .skip-link, .phq-skip-link, .sr-only')) continue
    const rect = el.getBoundingClientRect()
    if (rect.width < 2 || rect.height < 2) continue
    const style = getComputedStyle(el)
    if (style.visibility === 'hidden' || style.display === 'none' || Number.parseFloat(style.opacity) === 0) continue
    if (n >= 600) break
    el.setAttribute('data-ix', String(n))
    // The page you are on, the pressed segment, the open tab, the checked
    // step: already in their final state, so a hover that adds nothing is fine.
    const isCurrent = el.matches('[aria-current]:not([aria-current="false"], [aria-current=""]), [aria-pressed="true"], [aria-selected="true"], .exact-active, .nav-current, .phq-nav-item-active, .is-on, .is-current, .active') || (el.tagName === 'LABEL' && !!el.control && !!el.control.checked)
    const props = style.transitionProperty.split(',').map(s => s.trim())
    const durations = style.transitionDuration.split(',').map(s => parseFloat(s) * (s.trim().endsWith('ms') ? 1 : 1000))
    const longest = Math.max(...durations)
    // The timing of the colour or fill change, the part of a hover a person
    // reads first. Lists repeat when shorter than transition-property.
    const timings = style.transitionTimingFunction.split(/,(?![^(]*\\))/).map(s => s.trim())
    const paint = props.findIndex(p => ['all', 'color', 'background-color', 'background', 'opacity', 'box-shadow', 'border-color', 'text-decoration-color'].includes(p))
    const timing = paint === -1 ? '' : Math.round(durations[paint % durations.length]) + 'ms ' + timings[paint % timings.length]
    const classes = [...el.classList].filter(c => !/^(nav-current|phq-nav-item-active|is-on|is-current|active|exact-active|router-link-active)$/.test(c)).sort().join('.')
    out.push({
      i: n++,
      key: (isCurrent ? 'current ' : '') + el.tagName.toLowerCase() + (classes ? '.' + classes : '') + (el.parentElement ? ' < ' + el.parentElement.tagName.toLowerCase() + (el.parentElement.classList[0] ? '.' + el.parentElement.classList[0] : '') : ''),
      sample: (el.textContent || el.getAttribute('aria-label') || '').trim().replace(/\\s+/g, ' ').slice(0, 40),
      transition: longest > 0 && !props.includes('none') ? props.slice(0, 4).join(',') + ' ' + Math.round(longest) + 'ms' : '',
      timing,
      disabled: el.matches(':disabled, [aria-disabled="true"]'),
      current: isCurrent,
      label: el.tagName === 'LABEL',
    })
  }
  return out
})()`

// What a user can see change: the element and its first few descendants.
const SNAPSHOT = (i: number): string => `(() => {
  const el = document.querySelector('[data-ix="${i}"]')
  if (!el) return null
  const props = ['color', 'backgroundColor', 'backgroundImage', 'borderTopColor', 'opacity', 'boxShadow', 'transform', 'translate', 'scale', 'textDecorationLine', 'textDecorationColor', 'filter', 'outlineStyle', 'outlineWidth', 'outlineColor']
  const read = node => { const s = getComputedStyle(node); return Object.fromEntries(props.map(p => [p, s[p]])) }
  const nodes = [el, ...el.querySelectorAll('*')].slice(0, 6)
  return nodes.map(read)
})()`

// The focused ring against what sits behind it: WCAG 1.4.11 asks 3:1 of a
// focus indicator. An outward outline sits on the nearest ancestor background;
// an inset outline sits on the control itself. Translucent layers are
// composited down to the page canvas. Background images are not read.
const RING = (i: number, theme: string): string => `(() => {
  const el = document.querySelector('[data-ix="${i}"]')
  if (!el) return null
  const style = getComputedStyle(el)
  if (style.outlineStyle === 'none' || !(parseFloat(style.outlineWidth) > 0)) return null
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  const rgba = (c) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = '#000'; ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); const d = ctx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3] / 255] }
  const over = (top, under) => [0, 1, 2].map(k => top[k] * top[3] + under[k] * (1 - top[3])).concat(1)
  const layers = []
  for (let node = parseFloat(style.outlineOffset) < 0 ? el : el.parentElement; node; node = node.parentElement) {
    const c = rgba(getComputedStyle(node).backgroundColor)
    if (c[3] > 0) layers.push(c)
    if (c[3] >= 1) break
  }
  let back = '${theme}' === 'dark' ? [16, 17, 20, 1] : [255, 255, 255, 1]
  for (const layer of layers.reverse()) back = over(layer, back)
  const ring = over(rgba(style.outlineColor), back)
  const lum = c => { const f = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]) }
  const [hi, lo] = [lum(ring), lum(back)].sort((a, b) => b - a)
  const hex = c => '#' + c.slice(0, 3).map(v => Math.round(v).toString(16).padStart(2, '0')).join('')
  return { ratio: Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100, ring: hex(ring), back: hex(back) }
})()`

function diff(before: Array<Record<string, string>>, after: Array<Record<string, string>>, focus = false): string[] {
  const changed = new Set<string>()
  before.forEach((node, index) => {
    for (const [prop, value] of Object.entries(node)) {
      if (!focus && prop.startsWith('outline')) continue
      if (after[index]?.[prop] !== value) changed.add(index ? `child.${prop}` : prop)
    }
  })
  return [...changed]
}

/**
 * Prepare a throwaway SQLite DB, seed a throwaway user/team, and mint an
 * auth-token cookie via the app's own buddy CLI. Never touches local DB files.
 */
function prepareThrowawayDb(): { dbDir: string, dbPath: string, cookie: string } {
  const dbDir = mkdtempSync(join(tmpdir(), 'projectshq-ix-db-'))
  const dbPath = join(dbDir, 'audit.sqlite')
  const env = { ...process.env, DB_CONNECTION: 'sqlite', DB_DATABASE_PATH: dbPath, APP_ENV: 'development' }

  const migrated = spawnSync('bun', ['node_modules/@stacksjs/buddy/dist/cli.js', 'migrate', '--no-generate', '--force'], {
    cwd: process.cwd(),
    env,
    encoding: 'utf8',
  })
  if (migrated.status !== 0) {
    rmSync(dbDir, { recursive: true, force: true })
    throw new Error(`Throwaway DB migration failed:\n${migrated.stderr || migrated.stdout}`)
  }

  const now = new Date().toISOString()
  const sqlite = new Database(dbPath)
  try {
    sqlite.query('INSERT INTO users (id, name, email, password, created_at, updated_at) VALUES (1, ?, ?, ?, ?, ?)')
      .run('Audit User', 'audit@projectshq.local', 'audit-hash', now, now)
    sqlite.query('INSERT INTO teams (id, uuid, name, member_count, status, created_at, updated_at) VALUES (1, ?, ?, 1, ?, ?, ?)')
      .run('team-audit', 'Audit Team', 'active', now, now)
    sqlite.query('INSERT INTO team_members (uuid, team_id, user_id, role, status, created_at, updated_at) VALUES (?, 1, 1, ?, ?, ?, ?)')
      .run('tm-audit-1', 'owner', 'active', now, now)
  }
  finally {
    sqlite.close()
  }

  const minted = spawnSync('bun', ['node_modules/@stacksjs/buddy/dist/cli.js', 'auth:mint-token', '--email', 'audit@projectshq.local', '--name', 'interaction-audit', '--json'], {
    cwd: process.cwd(),
    env,
    encoding: 'utf8',
  })
  if (minted.status !== 0) {
    rmSync(dbDir, { recursive: true, force: true })
    throw new Error(`Minting throwaway auth token failed:\n${minted.stderr || minted.stdout}`)
  }

  const line = (minted.stdout || '').trim().split('\n').reverse().find(l => l.trim().startsWith('{'))
  if (!line) {
    rmSync(dbDir, { recursive: true, force: true })
    throw new Error(`Could not parse minted token JSON:\n${minted.stdout}`)
  }
  const parsed = JSON.parse(line) as { access_token?: string }
  if (!parsed.access_token) {
    rmSync(dbDir, { recursive: true, force: true })
    throw new Error('Minted token output had no access_token.')
  }

  return { dbDir, dbPath, cookie: `auth-token=${encodeURIComponent(parsed.access_token)}` }
}

/**
 * `buddy dev:api` + `buddy serve` on free ports, as production runs it:
 * started in their own process groups so the whole tree goes down with them,
 * and ready only once both the API health endpoint and web server answer.
 */
async function startServe(dbPath?: string): Promise<{ origin: string, stop: () => void }> {
  const basePort = 14000 + Math.floor(Math.random() * 400) * 2
  const webPort = basePort
  const apiPort = basePort + 1
  const env = {
    ...process.env,
    APP_ENV: process.env.APP_ENV || 'development',
    PORT_API: String(apiPort),
    API_URL: `http://127.0.0.1:${apiPort}`,
    ...(dbPath ? { DB_CONNECTION: 'sqlite', DB_DATABASE_PATH: dbPath } : {}),
  }
  const apiProc = spawn('bun', ['node_modules/@stacksjs/buddy/dist/cli.js', 'dev:api'], {
    cwd: process.cwd(),
    detached: true,
    stdio: ['ignore', 'ignore', 'pipe'],
    env,
  })
  const webProc = spawn('bun', ['node_modules/@stacksjs/buddy/dist/cli.js', 'serve', '--port', String(webPort)], {
    cwd: process.cwd(),
    detached: true,
    stdio: ['ignore', 'ignore', 'pipe'],
    env,
  })
  let apiStderr = ''
  let webStderr = ''
  apiProc.stderr?.on('data', (chunk: Buffer) => { apiStderr = (apiStderr + chunk.toString('utf8')).slice(-8192) })
  webProc.stderr?.on('data', (chunk: Buffer) => { webStderr = (webStderr + chunk.toString('utf8')).slice(-8192) })
  const killGroup = (proc: ReturnType<typeof spawn>): void => {
    try { if (proc.pid) process.kill(-proc.pid, 'SIGKILL') }
    catch { proc.kill('SIGKILL') }
  }
  const stop = (): void => {
    killGroup(webProc)
    killGroup(apiProc)
  }
  const apiOrigin = `http://127.0.0.1:${apiPort}`
  const origin = `http://127.0.0.1:${webPort}`
  for (const deadline = Date.now() + 120_000; Date.now() < deadline;) {
    if (apiProc.exitCode !== null || webProc.exitCode !== null) break
    try {
      const [apiRes, webRes] = await Promise.all([
        fetch(`${apiOrigin}/api/health`, { signal: AbortSignal.timeout(10_000) }),
        fetch(`${origin}/`, { signal: AbortSignal.timeout(10_000) }),
      ])
      await Promise.all([apiRes.arrayBuffer(), webRes.arrayBuffer()])
      if (apiRes.ok) return { origin, stop }
    }
    catch { await Bun.sleep(400) }
  }
  stop()
  throw new Error(`buddy dev:api / serve did not answer on ports ${apiPort}/${webPort}.\nAPI:\n${apiStderr.split('\n').slice(-10).join('\n')}\nWEB:\n${webStderr.split('\n').slice(-10).join('\n')}`)
}

async function setCookies(cdp: Cdp, origin: string, cookieStr: string): Promise<void> {
  for (const pair of cookieStr.split(';').map(part => part.trim()).filter(Boolean)) {
    const at = pair.indexOf('=')
    if (at <= 0) continue
    await cdp.send('Network.setCookie', { name: pair.slice(0, at), value: pair.slice(at + 1), url: origin })
  }
}

async function measurePage(
  cdp: Cdp,
  routeLabel: string,
  theme: 'light' | 'dark',
  failures: string[],
): Promise<number> {
  await cdp.evaluate(`document.getElementById('__ix_freeze')?.remove()`)
  await cdp.evaluate(`document.documentElement.setAttribute('data-theme', '${theme}')`)
  const items = await cdp.evaluate<Array<{ i: number, key: string, sample: string, transition: string, timing: string, disabled: boolean, current: boolean, label: boolean }>>(COLLECT)
  if (!items.length) {
    failures.push(`${routeLabel} [${theme}]: measured no controls; the page did not render, or rendered empty`)
    return 0
  }
  // Transitions are read above; from here on they would only make the
  // forced states report their starting frame.
  await cdp.evaluate(`(() => { const s = document.createElement('style'); s.id = '__ix_freeze'; s.textContent = '*, *::before, *::after { transition: none !important; animation-play-state: paused !important; }'; document.head.appendChild(s) })()`)
  const doc = asRecord(await cdp.send('DOM.getDocument', { depth: 0 }))
  const rootId = Number(asRecord(doc.root).nodeId)
  const groups = new Map<string, Group>()
  for (const item of items) {
    const found = asRecord(await cdp.send('DOM.querySelector', { nodeId: rootId, selector: `[data-ix="${item.i}"]` }))
    const nodeId = Number(found.nodeId)
    if (!nodeId) continue
    const before = await cdp.evaluate<Array<Record<string, string>>>(SNAPSHOT(item.i))
    if (!before?.length) continue
    await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['hover'] })
    const hovered = await cdp.evaluate<Array<Record<string, string>>>(SNAPSHOT(item.i))
    await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['focus', 'focus-visible'] })
    const focused = await cdp.evaluate<Array<Record<string, string>>>(SNAPSHOT(item.i))
    const ring = focused[0].outlineStyle !== 'none' && Number.parseFloat(focused[0].outlineWidth) > 0
    const seen = ring && !item.label ? await cdp.evaluate<{ ratio: number, ring: string, back: string } | null>(RING(item.i, theme)) : null
    await cdp.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] })
    const focusChange = diff(before, focused, true)
    const focus = item.label || ring || focusChange.includes('boxShadow') || focusChange.some(p => p.startsWith('outline'))
    const group = groups.get(item.key) || { key: item.key, count: 0, sample: item.sample, transition: item.transition, timings: new Set<string>(), hoverChange: [], focus, disabled: item.disabled, current: item.current, label: item.label }
    // A group passes when any member shows it: the first of a row of
    // tabs is often the selected one, which rightly does not change.
    group.hoverChange = [...new Set([...group.hoverChange, ...diff(before, hovered)])]
    group.focus = group.focus && focus
    if (seen && (!group.ring || seen.ratio < group.ring.ratio)) group.ring = seen
    group.transition = group.transition || item.transition
    if (item.timing) group.timings.add(item.timing)
    group.count++
    groups.set(item.key, group)
  }
  await cdp.evaluate(`document.getElementById('__ix_freeze')?.remove()`)

  for (const group of groups.values()) {
    const problems: string[] = []
    const top = group.hoverChange.filter(p => !p.startsWith('child.'))
    if (group.disabled) {
      if (top.some(p => ['transform', 'translate', 'scale', 'boxShadow', 'backgroundColor'].includes(p))) problems.push(`disabled but hover changes ${top.join(',')}`)
    }
    else {
      if (!group.transition) problems.push('no transition')
      const off = [...group.timings].filter(t => !/^150ms (ease-in-out|cubic-bezier\(0\.42, 0, 0\.58, 1\)|cubic-bezier\(0\.4, 0, 0\.2, 1\))$/.test(t))
      if (off.length) problems.push(`eases over ${off.join(' / ')}, not 150ms ease-in-out`)
      if (!group.hoverChange.length && !group.current) problems.push('hover changes nothing')
      else if (!group.current && group.hoverChange.every(p => p === 'borderTopColor')) problems.push('hover only swaps border-color')
      if (!group.focus) problems.push('no focus-visible ring')
      else if (group.ring && group.ring.ratio < 3) problems.push(`focus ring ${group.ring.ring} on ${group.ring.back} is ${group.ring.ratio}:1, under 3:1`)
    }
    const line = `${routeLabel} [${theme}] ${group.key} x${group.count} "${group.sample}"`
    if (problems.length) failures.push(`${line}: ${problems.join('; ')}`)
    else if (VERBOSE) console.log(`ok  ${line}: ${group.transition} | ${group.hoverChange.join(',')}`)
  }
  return groups.size
}

async function main(): Promise<void> {
  const base = process.env.BASE_URL
  const envCookie = process.env.COOKIE ?? ''
  const throwaway = !base && !envCookie ? prepareThrowawayDb() : undefined
  const served = base ? undefined : await startServe(throwaway?.dbPath)
  const origin = base || served!.origin
  const sessionCookie = envCookie || throwaway?.cookie || ''

  // Prime the default workspace/board/cards in the throwaway DB before walking dashboard routes.
  if (throwaway && sessionCookie) {
    await fetch(`${origin}/api/workspace`, {
      headers: { cookie: sessionCookie, accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    }).then(r => r.arrayBuffer()).catch(() => {})
  }

  const publicRoutes = CUSTOM_ROUTES ?? PUBLIC_ROUTES
  const walkDashboard = !CUSTOM_ROUTES && Boolean(sessionCookie)

  const profile = mkdtempSync(join(tmpdir(), 'hq-interactions-'))
  const chrome = Bun.spawn([chromePath(), '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--hide-scrollbars', '--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', 'about:blank'], { stdout: 'ignore', stderr: 'ignore' })

  const failures: string[] = []
  let totalRoutes = 0
  let totalGroups = 0
  try {
    const portFile = join(profile, 'DevToolsActivePort')
    for (let waited = 0; !existsSync(portFile); waited += 100) {
      if (waited > 30_000) throw new Error('Chrome did not open a debugging port.')
      await Bun.sleep(100)
    }
    const port = Number(readFileSync(portFile, 'utf8').split('\n')[0])
    let targets: Array<{ type: string, webSocketDebuggerUrl: string }> = []
    for (let tries = 0; !targets.some(t => t.type === 'page') && tries < 100; tries++) {
      targets = await fetch(`http://127.0.0.1:${port}/json/list`).then(r => r.json()).catch(() => [])
      await Bun.sleep(100)
    }
    const socket = new WebSocket(targets.find(t => t.type === 'page')!.webSocketDebuggerUrl)
    await new Promise(r => socket.addEventListener('open', r, { once: true }))
    const cdp = new Cdp(socket)
    await cdp.send('Page.enable')
    await cdp.send('DOM.enable')
    await cdp.send('CSS.enable')
    await cdp.send('Network.enable')
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false })

    // Phase 1: Public (or custom ROUTES) pages.
    await cdp.send('Network.clearBrowserCookies')
    if (CUSTOM_ROUTES && sessionCookie) await setCookies(cdp, origin, sessionCookie)

    for (const route of publicRoutes) {
      totalRoutes++
      for (const theme of THEMES) {
        await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: 'no-preference' }] })
        await cdp.send('Page.navigate', { url: 'about:blank' })
        await Bun.sleep(40)
        await cdp.send('Page.navigate', { url: `${origin}${route}` })
        for (let i = 0; i < 100; i++) {
          const loaded = await cdp.evaluate<boolean>(`location.href !== 'about:blank' && document.readyState === 'complete'`).catch(() => false)
          if (loaded) break
          await Bun.sleep(100)
        }
        await Bun.sleep(350)
        totalGroups += await measurePage(cdp, route, theme, failures)
      }
    }

    // Phase 2: Signed-in dashboard views navigated in-app so every section,
    // card drawer and the appearance modal render with live workspace data.
    if (walkDashboard) {
      await cdp.send('Network.clearBrowserCookies')
      await setCookies(cdp, origin, sessionCookie)
      totalRoutes += DASHBOARD_VIEWS.length

      for (const theme of THEMES) {
        await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: 'no-preference' }] })
        await cdp.send('Page.navigate', { url: 'about:blank' })
        await Bun.sleep(40)
        await cdp.send('Page.navigate', { url: `${origin}/dashboard` })
        for (let i = 0; i < 120; i++) {
          const ready = await cdp.evaluate<boolean>(`(() => {
            if (location.href === 'about:blank' || document.readyState !== 'complete') return false
            return !!document.querySelector('[data-card-id]') && !document.querySelector('.phq-skeleton')
          })()`).catch(() => false)
          if (ready) break
          await Bun.sleep(100)
        }
        await Bun.sleep(350)
        const hydrated = await cdp.evaluate<boolean>(`!!document.querySelector('[data-card-id]')`).catch(() => false)
        if (!hydrated) {
          failures.push(`/dashboard [${theme}]: signed-in workspace did not hydrate with cards`)
          continue
        }

        for (const view of DASHBOARD_VIEWS) {
          if (view.nav) {
            const clicked = await cdp.evaluate<boolean>(`(() => {
              const target = [...document.querySelectorAll('aside nav .phq-nav-item')].find(el => (el.textContent || '').trim().startsWith(${JSON.stringify(view.nav)}))
              if (!target) return false
              target.click()
              return true
            })()`)
            if (!clicked) {
              failures.push(`${view.label} [${theme}]: sidebar nav item "${view.nav}" not found`)
              continue
            }
            await Bun.sleep(350)
          }
          if (view.action) {
            await cdp.evaluate(`(() => { ${view.action} })()`)
            await Bun.sleep(350)
          }
          totalGroups += await measurePage(cdp, view.label, theme, failures)
        }
      }
    }
    socket.close()
  }
  finally {
    chrome.kill()
    served?.stop()
    rmSync(profile, { recursive: true, force: true })
    if (throwaway) rmSync(throwaway.dbDir, { recursive: true, force: true })
  }

  if (failures.length) {
    console.log(failures.join('\n'))
    console.log(`\n${failures.length} interaction group(s) failed across ${totalRoutes} route(s) (${totalGroups} groups measured).`)
    process.exit(1)
  }
  console.log(`Interactions OK on ${totalRoutes} route(s) (${totalGroups} groups measured), light and dark.`)
}

await main()
