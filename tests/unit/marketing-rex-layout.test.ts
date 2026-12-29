/**
 * The Rex-style homepage: server-side highlighting, the scene's timing data,
 * and the CSS contract index.stx relies on.
 *
 * The homepage ships no script of its own. Tabs, the workflow accordion and
 * Play/Pause are radios and a checkbox that resources/data/home-css.ts drives
 * with `:checked` sibling selectors, so an id that drifts between the data,
 * the markup and the stylesheet breaks a control silently. These tests pin
 * that contract, the line budgets that keep the panes from clipping, the
 * claims the story makes about the product, and the no-dash rule.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import theme from '../../config/css'
import { loadCssEngine } from '../../node_modules/@stacksjs/stx/dist/dev-server/ts-css.js'
import { mergeCssConfig } from '../../node_modules/@stacksjs/stx/dist/ts-css-config.js'
import { cardKeysOfPullRequest } from '../../app/Services/GitHub/inbound'
import { features } from '../../resources/data/features'
import { escapeHtml, highlightCli, highlightJson, highlightPrompt, highlightRow, highlightTs, visibleText } from '../../resources/data/highlight'
import {
  BEATS,
  cardActivity,
  cardPullRequest,
  cardStatus,
  cycleBarStyle,
  cycleDone,
  explorerTabs,
  faqs,
  heroSnippet,
  LEFT_BUDGET,
  phoneInbox,
  phoneIssues,
  pillars,
  platformTargets,
  RIGHT_BUDGET,
  statusTone,
  terminalLines,
  terminalStats,
  timed,
  typingDuration,
  workflowSteps,
} from '../../resources/data/home'
import { HOME_STEP_IDS, HOME_TAB_IDS } from '../../resources/data/home-css'

const ROOT = join(import.meta.dir, '../..')
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8')
const INDEX = read('resources/views/index.stx')
const PAGE = INDEX.slice(INDEX.indexOf('</script>'), INDEX.indexOf('@endsection'))
const CSS = ((theme as { preflights?: { getCSS: () => string }[] }).preflights ?? []).map(p => p.getCSS()).join('\n')
const HOME_START = CSS.indexOf('.home-bento {')
const DASHES = /[\u2013\u2014]/

async function generate(markup: string): Promise<string> {
  const engine = await loadCssEngine()
  if (!engine?.extractClasses)
    throw new Error('The installed STX CSS engine is required')
  const merged = mergeCssConfig(engine.defaultConfig || engine.config, theme)
  const generator = new engine.CSSGenerator(merged.config)
  for (const name of [...engine.extractClasses(markup)])
    generator.generate(name)
  return generator.toCSS(false, false)
}

describe('server-side highlighting', () => {
  test('escapes markup before it is wrapped', () => {
    // Quotes stay literal on purpose: the output only ever lands in element
    // content, and the string tokenizers match on the quote characters.
    expect(escapeHtml('<a href="x">&</a>')).toBe('&lt;a href="x"&gt;&amp;&lt;/a&gt;')
    expect(highlightCli('echo "<script>"')).not.toContain('<script>')
    expect(highlightJson('{"a":"<b>"}')).not.toContain('<b>')
    expect(highlightTs('const a = "<b>"')).not.toContain('<b>')
    expect(highlightRow({ lead: '<i>', target: '<b>', result: '&', tail: '', tone: 'ok' })).not.toMatch(/<i>|<b>/)
  })

  test('the visible text survives highlighting unchanged', () => {
    for (const line of ['curl $PHQ/boards/1/cards \\', '  --json \'{"title":"Checkout times out",', 'git switch -c web-142-checkout-timeout', heroSnippet])
      expect(visibleText(highlightCli(line))).toBe(line)
    for (const line of ['    "sprint_id":14,"story_points":3}\'', '{"card":{"card_key":"WEB-142",...}}'])
      expect(visibleText(highlightJson(line))).toBe(line)
    expect(visibleText(highlightPrompt('gh pr ready'))).toBe('$ gh pr ready')
  })

  test('tokens get their classes', () => {
    const cli = highlightCli('gh pr create --draft --fill')
    expect(cli).toContain('<span class="tok-cmd">gh</span>')
    expect(cli).toContain('<span class="tok-flag">--draft</span>')
    expect(highlightCli('curl -H "Authorization: Bearer $TOKEN"')).toContain('<span class="tok-str">"Authorization: Bearer $TOKEN"</span>')
    const json = highlightJson('{"card_key":"WEB-142","points":3,"ok":true}')
    expect(json).toContain('<span class="tok-prop">"card_key"</span>:')
    expect(json).toContain('<span class="tok-str">"WEB-142"</span>')
    expect(json).toContain('<span class="tok-num">3</span>')
    expect(json).toContain('<span class="tok-bool">true</span>')
  })

  test('a list row carries its tone on the badge', () => {
    const html = highlightRow({ lead: 'PR', target: '#318 ready for review', result: 'In Review', tail: '', tone: 'warn' })
    expect(html).toContain('row-badge--warn')
    expect(visibleText(html)).toBe('PR#318 ready for reviewIn Review')
  })
})

describe('scene timing', () => {
  test('typing time scales with length and stays within bounds', () => {
    expect(typingDuration(1)).toBe(260)
    expect(typingDuration(200)).toBe(900)
    const line = timed('hello', 120)
    expect(line.chars).toBe(5)
    expect(line.style).toBe(`--delay:${120}ms;--chars:5;--dur:${typingDuration(5)}ms`)
  })

  test('the story runs in order: request, created, branch, draft, ready, merge, synced', () => {
    const order = [BEATS.request, BEATS.created, BEATS.branch, BEATS.draft, BEATS.ready, BEATS.merge, BEATS.synced]
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    const delays = terminalLines.map(line => line.delayMs)
    expect([...delays].sort((a, b) => a - b)).toEqual(delays)
    // Each command finishes typing before the next one starts.
    for (let i = 1; i < terminalLines.length; i++)
      expect(terminalLines[i - 1].delayMs + terminalLines[i - 1].durMs).toBeLessThanOrEqual(terminalLines[i].delayMs)
  })

  test('the card walks Todo, In Progress, In Review, Done, each just after its command', () => {
    expect(cardStatus.map(state => [state.label, state.tone])).toEqual([['Todo', 'todo'], ['In Progress', 'progress'], ['In Review', 'review'], ['Done', 'done']])
    expect(cardStatus[0].inMs).toBe(BEATS.created)
    const command = (text: string) => terminalLines.find(line => line.text.includes(text))!
    expect(cardStatus[1].inMs).toBeGreaterThan(command('--draft').delayMs)
    expect(cardStatus[2].inMs).toBeGreaterThan(command('gh pr ready').delayMs)
    expect(cardStatus[3].inMs).toBeGreaterThan(command('gh pr merge').delayMs)
    expect(cardPullRequest.map(state => state.inMs).slice(1)).toEqual(cardStatus.slice(1).map(state => state.inMs))
    expect(phoneIssues[0].status.map(state => [state.label, state.inMs])).toEqual(cardStatus.map(state => [state.label, state.inMs]))
  })

  test('the cycle grows by the estimate when the issue lands and completes it on the merge', () => {
    const scope = terminalStats.find(stat => stat.label === 'Cycle 14 scope')!.states
    expect(scope.map(state => [state.label, state.inMs])).toEqual([['37 pts', 0], ['40 pts', BEATS.created]])
    const done = terminalStats.find(stat => stat.label === 'Done')!.states
    expect(done.map(state => state.label)).toEqual(['31 pts', '34 pts'])
    expect(cycleDone.at(-1)).toMatchObject({ label: '34 of 40 points', inMs: cardStatus.at(-1)!.inMs })
    expect(cycleBarStyle).toBe(`--from:78%;--to:85%;--in:${cardStatus.at(-1)!.inMs}ms`)
  })

  test('the inbox hears about the merge after the card is done', () => {
    expect(phoneInbox[0].delayMs).toBeGreaterThan(cardStatus.at(-1)!.inMs)
    expect(cardActivity.at(-1)!.text).toBe('pr #318 merged, Done')
  })

  test('a status badge is coloured by what it says', () => {
    expect(statusTone('Done')).toBe('done')
    expect(statusTone('In Review')).toBe('review')
    expect(statusTone('In Progress')).toBe('progress')
    expect(statusTone('Todo')).toBe('todo')
  })

  test('left-pane lines fit 44 characters and right-pane lines fit 28', () => {
    const left = [...terminalLines, ...workflowSteps.flatMap(step => step.output)]
    const right = [...cardActivity, ...phoneInbox, ...phoneIssues.map(issue => ({ text: issue.title }))]
    for (const line of left) expect({ line: line.text, over: line.text.length > LEFT_BUDGET }).toEqual({ line: line.text, over: false })
    for (const line of right) expect({ line: line.text, over: line.text.length > RIGHT_BUDGET }).toEqual({ line: line.text, over: false })
  })
})

describe('the story is what the product does', () => {
  test('the branch in the terminal names the card the pull request moves', () => {
    const branch = terminalLines.find(line => line.text.startsWith('$ git switch -c '))!.text.split(' ').at(-1)!
    expect(cardKeysOfPullRequest({ title: '', body: '', head: { ref: branch } })).toEqual(['WEB-142'])
    expect(cardKeysOfPullRequest({ title: 'Faster checkout', body: '', head: { ref: 'faster-checkout' } })).toEqual([])
  })

  test('the request goes to the route that creates a card, with fields it reads', () => {
    expect(read('routes/api.ts')).toContain('route.post(\'/boards/:boardId/cards\', \'Actions/Cards/CreateCardAction\')')
    const action = read('app/Actions/Cards/CreateCardAction.ts')
    for (const field of ['body.title', 'body.sprint_id', 'body.story_points', 'body.priority', 'body.card_type'])
      expect(action).toContain(field)
    // The answer the terminal prints: the card, carrying its key.
    expect(action).toContain('jsonResponse({ card: formatCard(card), githubError }, 201)')
  })

  test('the deploy step uses the deployments route the integration page documents', () => {
    expect(read('routes/hq.ts')).toContain('route.post(\'/api/v1/integrations/deployments\'')
  })

  test('no platform claims an iOS app or a command line tool that does not exist', () => {
    const copy = JSON.stringify([platformTargets, explorerTabs.map(tab => [tab.title, tab.lead, tab.points])])
    expect(copy).toContain('There is no iOS app yet.')
    expect(copy).not.toMatch(/App Store|TestFlight|projectshq issue/)
    expect(features.find(item => item.slug === 'mac-app')?.facts.find(fact => fact.term === 'Status')?.value).toMatch(/Release candidate/)
  })
})

describe('the CSS-only controls', () => {
  test('explorer tabs match the ids the stylesheet styles', () => {
    expect(explorerTabs.map(tab => tab.id)).toEqual([...HOME_TAB_IDS])
    for (const id of HOME_TAB_IDS)
      expect(CSS).toContain(`#it-${id}:checked ~ .tabs-ui .tab-panel[data-tab="${id}"]`)
  })

  test('workflow steps match the ids the stylesheet styles', () => {
    expect(workflowSteps.map(step => step.id)).toEqual([...HOME_STEP_IDS])
    expect(workflowSteps.map(step => step.num)).toEqual(['01', '02', '03', '04', '05', '06'])
    for (const id of HOME_STEP_IDS)
      expect(CSS).toContain(`#wf-${id}:checked ~ .wf-grid .wf-out[data-step="${id}"]`)
  })

  test('the markup renders the radios before the UI they drive', () => {
    expect(PAGE.indexOf('id="it-{{ tab.id }}"')).toBeLessThan(PAGE.indexOf('<div class="tabs-ui">'))
    expect(PAGE.indexOf('id="wf-{{ step.id }}"')).toBeLessThan(PAGE.indexOf('<div class="wf-grid">'))
    expect(PAGE.indexOf('id="hero-pause"')).toBeLessThan(PAGE.indexOf('hero-desktop-card'))
  })

  test('Play/Pause pauses both the desktop and the phone pane', () => {
    expect(CSS).toMatch(/\.hero-pause-input:checked ~ \.hero-backdrop \*[^{]*\{[^}]*animation-play-state:\s*paused/)
    expect(PAGE).toContain('class="bento-pane hero-backdrop hero-desktop-card"')
    expect(PAGE).toContain('class="bento-pane hero-backdrop hero-phone-card"')
  })

  test('reduced motion shows every line finished and hides the pause control', () => {
    const block = CSS.slice(CSS.indexOf('@media (prefers-reduced-motion: reduce)', HOME_START))
    expect(block).toMatch(/\.typed \{\s*animation: none;/)
    expect(block).toContain('.hero-pause-btn { display: none; }')
    expect(block).toContain('.phone-inbox { animation: none; }')
    expect(block).toContain('.cycle-bar-fill { animation: none; }')
  })

  test('a typed line rests on its finished state, not on the animation fill', () => {
    const start = CSS.indexOf('  .typed {', HOME_START)
    const rule = CSS.slice(start, CSS.indexOf('}', start))
    expect(rule).not.toContain('clip-path: inset(0 100%')
    expect(rule).toContain('backwards')
    expect(rule).not.toMatch(/\bboth\b|\bforwards\b/)
  })

  test('every rule is scoped to the page that renders the bento', () => {
    const home = read('resources/data/home-css.ts')
    expect(home).toContain('export const HOME = \'html:has(.home-bento)\'')
    const body = CSS.slice(CSS.indexOf('@keyframes home-term-type'))
    // Outside the keyframes, every top-level block opens on the HOME scope or a media query around it.
    const tops = [...body.matchAll(/^(\S[^\n{]*)\{/gm)].map(m => m[1].trim()).filter(sel => !sel.startsWith('@keyframes') && !/^(?:from|to|\d)/.test(sel))
    expect(tops.filter(sel => !sel.startsWith('html:has(.home-bento)') && !sel.startsWith('@media'))).toEqual([])
    expect(PAGE).toContain('<div class="home-bento">')
  })

  test('the floating header overrides the site sheet, which sits outside the cascade layers', () => {
    expect(read('resources/partials/site-styles.stx')).toContain('.site-header { position: sticky;')
    expect(CSS).toMatch(/\.site-header \{\s*position: fixed !important;/)
    expect(CSS).toMatch(/\.site-header:focus-within \{\s*animation: none;/)
  })

  test('the API script scrolls inside its card instead of wrapping', () => {
    expect(CSS).toMatch(/\.term-scroll \{ overflow-x: auto; \}/)
    expect(CSS).toMatch(/\.term-scroll > \.typed \{ white-space: pre; width: max-content;/)
    // A scrolling region has to be reachable from the keyboard.
    expect(PAGE).toContain('class="term-body term-scroll" tabindex="0" aria-label="{{ tab.panelTitle }}"')
    expect(explorerTabs.filter(tab => tab.scroll).map(tab => tab.id)).toEqual(['api'])
  })

  test('code reads as typed, without arrow ligatures', () => {
    expect(CSS).toMatch(/\.term-surface \*, \.hero-snippet, \.hero-snippet \*, \.wf-command, \.wf-command \* \{\s*font-variant-ligatures: none;\s*font-feature-settings: "calt" 0, "liga" 0;/)
  })
})

describe('first paint stays cheap and readable', () => {
  test('offscreen bands and the stacked hero panes skip rendering', () => {
    expect(CSS).toMatch(/#workflows, #agents \{\s*content-visibility: auto;\s*contain-intrinsic-size: auto \d+px;/)
    expect(CSS).toMatch(/\.hero-desktop-card, \.hero-phone-card \{\s*content-visibility: auto;/)
  })

  test('no text animation fades, so a mid-animation contrast sample still passes', () => {
    for (const name of ['home-term-line', 'home-state-in', 'home-state-out', 'home-card-in']) {
      const start = CSS.indexOf(`@keyframes ${name} {`)
      expect(start).toBeGreaterThan(-1)
      const block = CSS.slice(start, CSS.indexOf('\n}', start))
      expect({ name, fades: block.includes('opacity') }).toEqual({ name, fades: false })
    }
  })

  test('the wallpaper has a solid base color for contrast checks', () => {
    expect(CSS).toMatch(/\.hero-backdrop \{[^}]*linear-gradient[^}]*background-color: #2b2f8f;/)
  })

  test('light is the default and dark follows the same switches as the app', () => {
    const light = CSS.indexOf('--bento-canvas: #e8e9f1')
    expect(light).toBeGreaterThan(-1)
    expect(CSS).toContain('@media (prefers-color-scheme: dark) {\n  html:has(.home-bento):not([data-theme="light"]) {')
    expect(CSS).toContain('html:has(.home-bento)[data-theme="dark"] {')
  })
})

describe('the page contract', () => {
  test('no client script of its own', () => {
    expect(PAGE).not.toContain('<script')
    expect(INDEX).not.toContain('<script client>')
  })

  test('keeps the title, description, canonical path and the app structured data', () => {
    expect(INDEX).toContain('const pageTitle = \'Project management in step with GitHub\'')
    expect(INDEX).toContain('const canonicalPath = \'/\'')
    expect(INDEX).toContain('softwareApplication(siteUrl, pageDescription)')
  })

  test('the FAQ is also structured data, from the same list', () => {
    expect(INDEX).toContain('\'@type\': \'FAQPage\'')
    expect(PAGE).toContain('@foreach(faqs as item)')
    expect(faqs.length).toBeGreaterThan(3)
  })

  test('signed-in visitors get the workspace, not a second sign-up', () => {
    expect(INDEX).toContain('requestContext.cookie(\'auth-token\')')
    expect(PAGE.match(/href="\/dashboard"/g)).toHaveLength(2)
    expect(PAGE.match(/href="\/register"/g)).toHaveLength(2)
  })

  test('every link on the page leads to a feature, a use case or a comparison that exists', () => {
    const slugs = new Set(features.map(item => item.slug))
    const hrefs = [...pillars.map(p => p.href), ...explorerTabs.map(t => t.href), ...platformTargets.map(t => t.href)]
    for (const href of hrefs)
      expect({ href, exists: slugs.has(href.replace('/features/', '')) }).toEqual({ href, exists: true })
    for (const page of ['/features', '/use-cases'])
      expect(PAGE).toContain(`href="${page}"`)
    expect(PAGE).toContain('href="/compare/{{ rival.slug }}"')
  })

  test('no em or en dashes in the homepage, its data, its stylesheet or this file', () => {
    for (const path of ['resources/views/index.stx', 'resources/data/home.ts', 'resources/data/highlight.ts', 'resources/data/home-css.ts', 'tests/unit/marketing-rex-layout.test.ts'])
      expect({ path, dash: DASHES.test(read(path)) }).toEqual({ path, dash: false })
  })
})

describe('icon CSS', () => {
  test('the hugeicons the page and its scene data use generate', async () => {
    const source = INDEX + read('resources/data/home.ts')
    const icons = [...new Set([...source.matchAll(/i-hugeicons-[a-z0-9-]+/g)].map(m => m[0]))]
    expect(icons.length).toBeGreaterThan(10)
    const css = await generate(`<i class="${icons.join(' ')}"></i>`)
    expect(icons.filter(icon => !css.includes(icon))).toEqual([])
  })
})
