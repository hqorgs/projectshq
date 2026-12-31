/**
 * Web micro-interaction contract and real Chromium hover verification across
 * marketing pages, auth pages, and the web dashboard in light and dark modes.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { renderTemplateString } from '@stacksjs/stx'
import { findChrome, launch, navigate, waitFor } from '@stacksjs/testing/browser'
import { describe, expect, test } from 'bun:test'
import theme from '../../config/css'
import ui from '../../config/ui'
import { loadCssEngine } from '../../node_modules/@stacksjs/stx/dist/dev-server/ts-css.js'
import { mergeCssConfig } from '../../node_modules/@stacksjs/stx/dist/ts-css-config.js'
import { renderDashboard } from '../support/dashboard'

const ROOT = join(import.meta.dir, '../..')
const RESOURCES = resolve(ROOT, ui.root)
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8')
const THEME_CSS = ((theme as { preflights?: { getCSS: () => string }[] }).preflights ?? [])
  .map(p => p.getCSS())
  .join('\n')
const SITE_STYLES = read('resources/partials/site-styles.stx')
const HOME_CSS = read('resources/data/home-css.ts')

function walkStx(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory())
      out.push(...walkStx(p))
    else if (p.endsWith('.stx'))
      out.push(p)
  }
  return out
}

function findInteractiveTags(src: string): Array<{ tag: string, line: number }> {
  const res: Array<{ tag: string, line: number }> = []
  const re = /<(a|button)(?=[\s>])/g
  let m: RegExpExecArray | null
  while ((m = re.exec(src))) {
    let i = m.index
    let quote: string | null = null
    while (i < src.length) {
      const ch = src[i]
      if (quote) {
        if (ch === quote)
          quote = null
      }
      else if (ch === '"' || ch === '\'') {
        quote = ch
      }
      else if (ch === '>') {
        break
      }
      i++
    }
    res.push({ tag: src.slice(m.index, i + 1), line: src.slice(0, m.index).split('\n').length })
  }
  return res
}

async function compileUtilities(markup: string): Promise<string> {
  const engine = await loadCssEngine()
  if (!engine?.extractClasses)
    throw new Error('The installed STX CSS engine is required')
  const merged = mergeCssConfig(engine.defaultConfig || engine.config, theme)
  const generator = new engine.CSSGenerator(merged.config)
  for (const name of [...engine.extractClasses(markup)])
    generator.generate(name)
  return generator.toCSS(false, false)
}

async function renderMarketingHome(): Promise<string> {
  const path = resolve(RESOURCES, 'views/index.stx')
  const src = await Bun.file(path).text()
  const html = await renderTemplateString(src, path, {
    options: {
      layoutsDir: resolve(RESOURCES, ui.layoutsDir),
      partialsDir: resolve(RESOURCES, ui.partialsDir),
      componentsDir: resolve(RESOURCES, ui.componentsDir),
    },
  })
  const utilCss = await compileUtilities(html)
  return html.replace('</head>', `<style>${THEME_CSS}\n${utilCss}</style></head>`)
}

async function renderFeaturesIndex(): Promise<string> {
  const path = resolve(RESOURCES, 'views/features/index.stx')
  const src = await Bun.file(path).text()
  const html = await renderTemplateString(src, path, {
    options: {
      layoutsDir: resolve(RESOURCES, ui.layoutsDir),
      partialsDir: resolve(RESOURCES, ui.partialsDir),
      componentsDir: resolve(RESOURCES, ui.componentsDir),
    },
  })
  const utilCss = await compileUtilities(html)
  return html.replace('</head>', `<style>${THEME_CSS}\n${utilCss}</style></head>`)
}

async function renderAuthLogin(): Promise<string> {
  const path = resolve(RESOURCES, 'views/login.stx')
  const src = (await Bun.file(path).text())
    .replace('<LoginDashboard icon="phq-mark" eyebrow="ProjectsHQ" defaultRedirect="/dashboard" />', '<div data-stx-auth-card><a href="/forgot-password">Forgot password</a><button type="submit">Log in</button></div>')
  const html = await renderTemplateString(src, path, {
    options: {
      layoutsDir: resolve(RESOURCES, ui.layoutsDir),
      partialsDir: resolve(RESOURCES, ui.partialsDir),
      componentsDir: resolve(RESOURCES, ui.componentsDir),
    },
  })
  const utilCss = await compileUtilities(html)
  return html.replace('</head>', `<style>${THEME_CSS}\n${utilCss}</style></head>`)
}

async function renderStyledDashboard(): Promise<string> {
  const raw = await renderDashboard()
  const utilCss = await compileUtilities(raw)
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><style>${THEME_CSS}\n${utilCss}</style></head><body>${raw}</body></html>`
}

describe('web micro-interaction CSS contract', () => {
  test('core design system defines 150ms ease-in-out and tactile states on buttons and controls', () => {
    expect(THEME_CSS).toContain('html { --t-interactive: 150ms ease-in-out; }')

    for (const selector of [
      '.pill {',
      '.btn-primary {',
      '.btn-ghost {',
      '.btn-subtle {',
      '.phq-nav-item {',
      '.phq-row-tool {',
      '.phq-card {',
      '.theme-card {',
      '.phq-row {',
      '.phq-chip {',
      '.phq-input {',
      '.phq-switch {',
      '.phq-switch-thumb {',
      '.phq-md a {',
      '.phq-md-issue-link {',
      '.phq-skip-link {',
      '[data-stx-auth-card] a {',
      '[data-stx-auth-card] button {',
    ]) {
      const idx = THEME_CSS.indexOf(`\n${selector}`)
      expect(idx).toBeGreaterThan(-1)
      const block = THEME_CSS.slice(idx + 1, THEME_CSS.indexOf('}', idx) + 1)
      expect(block.includes('var(--t-interactive)') || block.includes('150ms ease-in-out')).toBe(true)
    }

    const ND = ':not(:disabled, [aria-disabled="true"])'
    expect(THEME_CSS).toContain(`.btn-primary:hover${ND} {`)
    expect(THEME_CSS).toContain('filter: brightness(1.06);')
    expect(THEME_CSS).toContain('translate: 0 -1px;')
    expect(THEME_CSS).toContain('translate: 0 0; scale: 0.985;')
    expect(THEME_CSS).toContain(`.btn-ghost:hover${ND} {`)
    expect(THEME_CSS).toContain('.btn-primary:is(:disabled, [aria-disabled="true"]), .btn-ghost:is(:disabled, [aria-disabled="true"]), .btn-subtle:is(:disabled, [aria-disabled="true"]) { opacity: 0.45; cursor: not-allowed; pointer-events: none; translate: none; scale: none; filter: none; box-shadow: none; }')
    expect(THEME_CSS).toContain('@media (prefers-reduced-motion: no-preference)')
    expect(THEME_CSS).toContain('@media (prefers-reduced-motion: reduce)')
  })

  test('marketing stylesheets define 150ms ease-in-out, arrow nudges, and reduced-motion guards', () => {
    for (const snippet of [
      'transition: background-color var(--t-interactive, 150ms ease-in-out), color var(--t-interactive, 150ms ease-in-out), border-color var(--t-interactive, 150ms ease-in-out), box-shadow var(--t-interactive, 150ms ease-in-out), filter var(--t-interactive, 150ms ease-in-out), translate var(--t-interactive, 150ms ease-in-out), scale var(--t-interactive, 150ms ease-in-out), opacity var(--t-interactive, 150ms ease-in-out);',
      '.cta-pill:active, .hero-announcement:active { translate: 0 0; scale: 0.985; }',
      '.cta-pill:hover .cta-pill-disc, .text-link:hover > i { translate: 2px 0; }',
      '.hero-pause-btn {',
      '.tab-pill {',
      '.wf-label {',
      '.faq-more a {',
    ])
      expect(HOME_CSS).toContain(snippet)

    for (const selector of [
      '.site-menu-link {',
      '.site-menu-button {',
      '.site-menu-item {',
      '.site-menu-foot > a {',
      '.site-icon-button {',
      '.site-mobile a, .site-mobile summary {',
      '.site-link {',
      '.site-row {',
      '.site-faq summary {',
    ]) {
      const idx = SITE_STYLES.indexOf(selector)
      expect(idx).toBeGreaterThan(-1)
      const block = SITE_STYLES.slice(idx, SITE_STYLES.indexOf('}', idx) + 1)
      expect(block).toContain('150ms ease-in-out')
    }
    expect(SITE_STYLES).toContain('.site-row:hover [class*="arrow-right"] { translate: 2px 0; }')
    expect(SITE_STYLES).toContain('@media (prefers-reduced-motion: reduce)')
  })

  test('every web link and button in STX templates uses 150ms transitions or a styled interactive class', () => {
    const cssBacked = /\b(?:btn-primary|btn-ghost|btn-subtle|cta-pill|hero-announcement|text-link|target|pillar|site-menu-link|site-menu-button|site-menu-item|site-icon-button|site-link|site-row|phq-nav-item|phq-row|phq-row-tool|phq-card|phq-chip|phq-switch|phq-skip-link|theme-card|link-fade|link-underline|link-quiet)\b/
    const files = [
      ...walkStx(join(ROOT, 'resources/views')),
      ...walkStx(join(ROOT, 'resources/components')),
      ...walkStx(join(ROOT, 'resources/partials')),
    ].sort()

    const missed: string[] = []
    for (const file of files) {
      const rel = file.slice(ROOT.length + 1)
      const src = readFileSync(file, 'utf8')
      for (const { tag, line } of findInteractiveTags(src)) {
        const cls = `${tag.match(/(?<!:)\bclass="([^"]*)"/)?.[1] || ''} ${tag.match(/:class="([^"]*)"/)?.[1] || ''}`
        const isAncestorStyled =
          (rel === 'resources/components/SiteHeader.stx' && (line > 120 || tag.includes('href="/features"') || tag.includes('href="/use-cases"') || tag.includes('href="/compare"')))
          || (rel === 'resources/views/index.stx' && tag.includes('href="/use-cases"'))
        const hasUtilityTransition = cls.includes('duration-150')
          && cls.includes('ease-in-out')
          && cls.includes('motion-reduce:transition-none')
          && /transition-(?:colors|all|opacity|transform)/.test(cls)
        if (!cssBacked.test(cls) && !isAncestorStyled && !hasUtilityTransition)
          missed.push(`${rel}:${line}`)
      }
    }
    expect(missed).toEqual([])
  })

  test('ts-css generates all transition, hover, active, semantic color, and motion-reduce utilities', async () => {
    const css = await compileUtilities(`
      <a class="group hover:text-ink hover:text-muted hover:border-line transition-colors transition-all transition-opacity transition-transform duration-150 ease-in-out hover:-translate-y-px hover:opacity-80 hover:opacity-85 hover:scale-110 active:scale-[0.985] active:scale-[0.99] active:scale-95 group-hover:-translate-x-0.5 motion-reduce:transition-none motion-reduce:transform-none"></a>
    `)
    for (const needle of [
      'color: var(--text)',
      'color: var(--text-2)',
      'border-color: var(--border)',
      'transition-duration: 150ms',
      'transition-timing-function: cubic-bezier(0.4, 0, 0.2, 1)',
      '@media (prefers-reduced-motion: reduce)',
      'transition-property: none',
      'transform: none',
    ])
      expect(css).toContain(needle)
  })
})

interface StyleSnapshot {
  bg: string
  color: string
  border: string
  transform: string
  translate: string
  scale: string
  filter: string
  shadow: string
  opacity: string
  deco: string
  duration: string
  timing: string
}

async function sampleHover(
  cdp: Awaited<ReturnType<typeof launch>>['cdp'],
  selector: string,
): Promise<{ rest: StyleSnapshot, hover: StyleSnapshot, childShift?: { rest: string, hover: string } }> {
  // Move cursor to neutral corner first to guarantee resting state.
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2 })
  await Bun.sleep(160)

  const coords = await cdp.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)})
    if (!el) return null
    el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
    const r = el.getBoundingClientRect()
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), w: r.width, h: r.height }
  })()`) as { x: number, y: number, w: number, h: number } | null

  if (!coords || coords.w === 0 || coords.h === 0)
    throw new Error(`Element not visible for hover test: ${selector}`)

  const readStyle = (): Promise<StyleSnapshot> => cdp.evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)})
    const s = getComputedStyle(el)
    return {
      bg: s.backgroundColor,
      color: s.color,
      border: s.borderTopColor,
      transform: s.transform,
      translate: s.translate,
      scale: s.scale,
      filter: s.filter,
      shadow: s.boxShadow,
      opacity: s.opacity,
      deco: s.textDecorationColor,
      duration: s.transitionDuration,
      timing: s.transitionTimingFunction,
    }
  })()`) as Promise<StyleSnapshot>

  const rest = await readStyle()
  const restChild = selector === '.cta-pill--primary'
    ? await cdp.evaluate(`(() => { const s = getComputedStyle(document.querySelector('.cta-pill--primary .cta-pill-disc')); return s.translate + '|' + s.transform })()`) as string
    : undefined

  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: coords.x, y: coords.y })
  await Bun.sleep(185)

  const hover = await readStyle()
  const hoverChild = selector === '.cta-pill--primary'
    ? await cdp.evaluate(`(() => { const s = getComputedStyle(document.querySelector('.cta-pill--primary .cta-pill-disc')); return s.translate + '|' + s.transform })()`) as string
    : undefined

  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2 })
  await Bun.sleep(60)

  return {
    rest,
    hover,
    childShift: restChild !== undefined && hoverChild !== undefined ? { rest: restChild, hover: hoverChild } : undefined,
  }
}

function hasVisualDelta(rest: StyleSnapshot, hover: StyleSnapshot): boolean {
  return rest.bg !== hover.bg
    || rest.color !== hover.color
    || rest.border !== hover.border
    || rest.transform !== hover.transform
    || rest.translate !== hover.translate
    || rest.scale !== hover.scale
    || rest.filter !== hover.filter
    || rest.shadow !== hover.shadow
    || rest.opacity !== hover.opacity
    || rest.deco !== hover.deco
}

function has150msTransition(snap: StyleSnapshot): boolean {
  const durations = snap.duration.split(',').map(part => part.trim())
  return durations.some(d => d === '0.15s' || d === '150ms')
    && (snap.timing.includes('ease-in-out') || snap.timing.includes('cubic-bezier(0.4, 0, 0.2, 1)'))
}

test.skipIf(!findChrome())('Chromium verifies 150ms transitions and hover deltas in light, dark, and reduced-motion modes', async () => {
  const [homeHtml, featuresHtml, loginHtml, dashHtml] = await Promise.all([
    renderMarketingHome(),
    renderFeaturesIndex(),
    renderAuthLogin(),
    renderStyledDashboard(),
  ])

  const board = { id: 1, name: 'Engineering', workspace_id: 5, key_prefix: 'ENG', github_repo_full_name: 'org/web' }
  const columns = [{ id: 1, board_id: 1, name: 'To do', github_state_mapping: 'open', wip_limit: 5 }]
  const cards = [{
    id: 1, card_key: 'ENG-1', title: 'Polish web hover timing', revision: 1, board_id: 1, column_id: 1,
    labels: [], priority: 'high', card_type: 'task', description: 'Verify 150ms ease-in-out', sprint_id: null,
    story_points: 2, due_date: null,
  }]
  const workspace = {
    boards: [board], teams: [], team: null, workspace: { id: 5, name: 'HQ' },
    user: { id: 3, email: 'test@localhost', name: 'Glenn' },
    activities: [], stats: { totalCards: 1, openCards: 1, doneCards: 0 }, priorityBreakdown: [],
    github: { connected: false, repos: [] },
  }

  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(req) {
      const path = new URL(req.url).pathname
      if (path === '/')
        return new Response(homeHtml, { headers: { 'Content-Type': 'text/html' } })
      if (path === '/features')
        return new Response(featuresHtml, { headers: { 'Content-Type': 'text/html' } })
      if (path === '/login')
        return new Response(loginHtml, { headers: { 'Content-Type': 'text/html' } })
      if (path === '/dashboard')
        return new Response(dashHtml, { headers: { 'Content-Type': 'text/html' } })
      if (path === '/api/workspace')
        return Response.json(workspace)
      if (path === '/api/boards/1')
        return Response.json({ board, columns, cards, sprints: [] })
      return new Response(null, { status: 204 })
    },
  })

  const { cdp, close } = await launch({ shared: false })
  try {
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 960,
      deviceScaleFactor: 1,
      mobile: false,
    })

    for (const mode of ['light', 'dark'] as const) {
      await cdp.send('Emulation.setEmulatedMedia', {
        features: [
          { name: 'prefers-color-scheme', value: mode },
          { name: 'prefers-reduced-motion', value: 'no-preference' },
        ],
      })

      // 1. Marketing homepage: primary pill, ghost pill, announcement, pause control, tab pill, inline link, target card, footer link, wallpaper pill
      await navigate(cdp, `${server.url}`)
      await cdp.evaluate(`document.documentElement.setAttribute('data-theme', ${JSON.stringify(mode)})`)
      await Bun.sleep(100)

      for (const selector of [
        '.hero-announcement',
        '.cta-pill--primary',
        '.cta-pill--ghost',
        '.hero-pause-btn',
        '.tab-pill[for="it-cycles"]',
        '.text-link',
        '.target',
        '.cta-pill--on-wallpaper',
        'footer a[href="/login"]',
      ]) {
        const res = await sampleHover(cdp, selector)
        expect({ mode, selector, timed: has150msTransition(res.rest), duration: res.rest.duration, timing: res.rest.timing })
          .toMatchObject({ mode, selector, timed: true })
        expect({ mode, selector, changed: hasVisualDelta(res.rest, res.hover) })
          .toEqual({ mode, selector, changed: true })
        if (selector === '.cta-pill--primary') {
          expect(res.rest.translate !== res.hover.translate || res.rest.transform !== res.hover.transform).toBe(true)
          expect(res.childShift?.rest).not.toBe(res.childShift?.hover)
        }
      }

      // 1b. Marketing subpage header & rows: nav menu link, icon button, header CTAs, feature row
      await navigate(cdp, `${server.url}features`)
      await cdp.evaluate(`document.documentElement.setAttribute('data-theme', ${JSON.stringify(mode)})`)
      await Bun.sleep(100)

      for (const selector of [
        '.site-menu-link[href="/use-cases"]',
        '.site-icon-button[aria-label="Switch between light and dark"]',
        'header a.btn-ghost',
        'header a.btn-primary',
        'a.site-row',
      ]) {
        const res = await sampleHover(cdp, selector)
        expect({ mode, selector, timed: has150msTransition(res.rest), duration: res.rest.duration, timing: res.rest.timing })
          .toMatchObject({ mode, selector, timed: true })
        expect({ mode, selector, changed: hasVisualDelta(res.rest, res.hover) })
          .toEqual({ mode, selector, changed: true })
      }

      // 2. Auth page: floating back link, theme toggle, auth card submit button
      await navigate(cdp, `${server.url}login`)
      await cdp.evaluate(`document.documentElement.setAttribute('data-theme', ${JSON.stringify(mode)})`)
      await Bun.sleep(100)

      for (const selector of [
        'a[href="/"]',
        'button[aria-label="Toggle theme"]',
        '[data-stx-auth-card] button[type="submit"]',
      ]) {
        const res = await sampleHover(cdp, selector)
        expect({ mode, selector, timed: has150msTransition(res.rest), duration: res.rest.duration, timing: res.rest.timing })
          .toMatchObject({ mode, selector, timed: true })
        expect({ mode, selector, changed: hasVisualDelta(res.rest, res.hover) })
          .toEqual({ mode, selector, changed: true })
      }

      // 3. Web dashboard: primary CTA, ghost button, sidebar nav item, Kanban card, filter pill
      await navigate(cdp, `${server.url}dashboard`)
      await waitFor(() => cdp.evaluate('!!document.querySelector("[data-card-id]")'), 5000, { label: 'dashboard cards rendered' })
      await cdp.evaluate(`document.documentElement.setAttribute('data-theme', ${JSON.stringify(mode)})`)
      await Bun.sleep(100)

      for (const selector of [
        'header .btn-primary',
        'header .btn-ghost',
        'aside nav .phq-nav-item',
        'aside button[aria-label="Toggle theme"]',
        '.phq-card',
      ]) {
        const res = await sampleHover(cdp, selector)
        expect({ mode, selector, timed: has150msTransition(res.rest), duration: res.rest.duration, timing: res.rest.timing })
          .toMatchObject({ mode, selector, timed: true })
        expect({ mode, selector, changed: hasVisualDelta(res.rest, res.hover) })
          .toEqual({ mode, selector, changed: true })
      }
    }

    // 4. Reduced motion stops movement while preserving 150ms colour fades
    await cdp.send('Emulation.setEmulatedMedia', {
      features: [
        { name: 'prefers-color-scheme', value: 'light' },
        { name: 'prefers-reduced-motion', value: 'reduce' },
      ],
    })
    await navigate(cdp, `${server.url}`)
    const reduced = await sampleHover(cdp, '.cta-pill--primary')
    expect(reduced.hover.translate).toBe('none')
    expect(reduced.hover.transform).toBe('none')
    expect(reduced.childShift?.hover).toBe('none|none')
    expect(has150msTransition(reduced.rest)).toBe(true)
  }
  finally {
    server.stop(true)
    await close()
  }
}, 60000)
