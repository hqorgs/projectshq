import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'bun:test'
import theme from '../../config/css'
import { HOME_CSS } from '../../resources/data/home-css'
import { INTERACTION_CSS, INTERACTION_SHORTCUTS } from '../../resources/data/interaction-css'

/**
 * The interaction contract: how links and controls move between rest, hover,
 * press and focus. scripts/validate-interactions.ts measures the live pages
 * in Chrome; this pins the rules that make those measurements pass.
 */
const flat = (css: string) => css.replace(/\s+/g, ' ')
const sheet = flat(readFileSync(new URL('../../config/css.ts', import.meta.url), 'utf8'))
const siteStyles = flat(readFileSync(new URL('../../resources/partials/site-styles.stx', import.meta.url), 'utf8'))
const brandLogo = readFileSync(new URL('../../resources/components/BrandLogo.stx', import.meta.url), 'utf8')
const home = flat(HOME_CSS)
const preflights = ((theme as { preflights?: { getCSS: () => string }[] }).preflights ?? []).map(entry => entry.getCSS())
const shortcuts = (theme as { shortcuts?: Record<string, string> }).shortcuts ?? {}
const ND = ':not(:disabled, [aria-disabled="true"])'

describe('the interaction baseline', () => {
  it('is registered right after the palette, ahead of every sheet that refines it', () => {
    expect(preflights.indexOf(INTERACTION_CSS)).toBe(1)
    expect(preflights.indexOf(HOME_CSS)).toBeGreaterThan(1)
  })

  it('declares one 150ms ease-in-out token on html and eases paint, never layout', () => {
    const css = flat(INTERACTION_CSS)
    expect(css).toContain('html { --t-interactive: 150ms ease-in-out; }')
    expect(css).not.toContain(':root {')
    expect(css).toContain('transition-duration: 150ms; transition-timing-function: ease-in-out;')
    expect(css).not.toMatch(/transition-property:[^;]*\b(width|height)\b/)
  })

  it('guards disabled controls and splits reduced motion from colour fades', () => {
    const css = flat(INTERACTION_CSS)
    expect(css).toContain('outline: 2px solid var(--focus-ring, var(--accent, currentColor)); outline-offset: 2px;')
    expect(css).toContain('cursor: not-allowed;')
    expect(css).toContain('translate: none !important; scale: none !important; filter: none !important;')
    expect(css).toContain('@media (prefers-reduced-motion: no-preference)')
    expect(css).toContain('translate: 2px 0;')
    expect(css).toContain('@media (prefers-reduced-motion: reduce)')
    expect(css).not.toContain('transition-duration: 0.01ms')
  })

  it('ships the link shortcuts', () => {
    for (const name of Object.keys(INTERACTION_SHORTCUTS))
      expect(shortcuts[name]).toBe(INTERACTION_SHORTCUTS[name as keyof typeof INTERACTION_SHORTCUTS])
    expect(brandLogo).toContain('link-fade')
  })
})

describe('the shared design system buttons and controls', () => {
  it('buttons ease on --t-interactive, primary brightens, ghosts fill and shadow, never while disabled', () => {
    expect(sheet).toContain('filter var(--t-interactive), translate var(--t-interactive), scale var(--t-interactive)')
    expect(sheet).toContain(`.btn-primary:hover\${ND} { background: var(--accent-hover); filter: brightness(1.06);`)
    expect(sheet).toContain(`.btn-ghost:hover\${ND} { color: var(--text); background: color-mix(in srgb, var(--text) 5%, var(--panel));`)
    expect(sheet).toContain(`.btn-subtle:hover\${ND} { color: var(--text); background: var(--hover); border-color: var(--border-2); }`)
    expect(sheet).toContain(`[data-stx-auth-card] button[type="submit"]:hover\${ND} { filter: brightness(1.06);`)
    expect(sheet).toContain(`const ND = '${ND}'`)
  })

  it('buttons, cards and trailing arrows move only when motion is welcome', () => {
    expect(sheet).toContain(`@media (prefers-reduced-motion: no-preference) { .btn-primary:hover\${ND}, .btn-ghost:hover\${ND}, [data-stx-auth-card] button[type="submit"]:hover\${ND}, .theme-card:hover\${ND} { translate: 0 -1px; }`)
    expect(sheet).toContain(`.btn-primary:active\${ND}, .btn-ghost:active\${ND}, .btn-subtle:active\${ND}, [data-stx-auth-card] button[type="submit"]:active\${ND}, .theme-card:active\${ND} { translate: 0 0; scale: 0.985; }`)
    expect(sheet).toContain(`.btn-primary:hover\${ND} > [class*="arrow-right"], .btn-ghost:hover\${ND} > [class*="arrow-right"] { translate: 2px 0; }`)
    expect(sheet).not.toContain('translateY(-1px)')
  })

  it('focus rings respect --focus-ring and reduced motion preserves colour fades', () => {
    expect(sheet).toContain('outline: 2px solid var(--focus-ring, var(--accent)); outline-offset: 2px;')
    expect(sheet).toContain(':root[data-theme="dark"] .phq-card:hover { box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.06), 0 8px 20px -8px rgba(0, 0, 0, 0.55); }')
    const reduce = sheet.slice(sheet.lastIndexOf('@media (prefers-reduced-motion: reduce)'))
    expect(reduce).toContain('animation-duration: 0.01ms !important;')
    expect(reduce).not.toContain('transition-duration: 0.01ms')
  })
})

describe('the marketing subpage styles', () => {
  it('uses --t-interactive, --focus-ring, and gated arrow/press motion', () => {
    expect(siteStyles).toContain('var(--t-interactive, 150ms ease-in-out)')
    expect(siteStyles).toContain('.site :focus-visible { outline: 2px solid var(--focus-ring, var(--accent)); outline-offset: 2px; }')
    expect(siteStyles).toContain('.site-row:hover [class*="arrow-right"] { translate: 2px 0; }')
    expect(siteStyles).toContain('.site-faq summary > span:last-child { transition: color var(--t-interactive, 150ms ease-in-out); }')
  })
})

describe('the homepage controls', () => {
  it('pills brighten, lift, press and nudge their disc only with motion allowed', () => {
    expect(home).toContain('filter: brightness(1.06);')
    expect(home).toContain('.hero-backdrop .cta-pill:focus-visible { outline-color: #f1f2fb !important; }')
    const motion = home.slice(home.lastIndexOf('@media (prefers-reduced-motion: no-preference)'))
    expect(motion).toContain('.cta-pill:hover, .hero-announcement:hover, .hero-pause-btn:hover, .pillar:hover { translate: 0 -1px; }')
    expect(motion).toContain('.cta-pill:active, .hero-announcement:active { translate: 0 0; scale: 0.985; }')
    expect(motion).toContain('.cta-pill:hover .cta-pill-disc, .text-link:hover > i { translate: 2px 0; }')
  })

  it('FAQ rows and workflow steps warm, and reduced motion keeps colour fades', () => {
    expect(home).toContain('.wf-label:hover { color: var(--bento-ink); background: var(--bento-soft); }')
    expect(home).toContain('.wf-label:hover .wf-num { color: var(--home-accent); }')
    expect(home).toContain('.faq-stack summary:hover, .faq-stack summary:hover i { color: var(--home-accent); }')
    const reduce = home.slice(home.lastIndexOf('@media (prefers-reduced-motion: reduce)'))
    expect(reduce).toContain('.faq-stack summary i { transition: color var(--t-interactive, 150ms ease-in-out); }')
    expect(reduce).not.toContain('transition-duration: 0.01ms')
  })
})
