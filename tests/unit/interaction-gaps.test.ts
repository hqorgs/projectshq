import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'bun:test'

/**
 * Two controls the interaction audit found with no hover of their own: the
 * skip link, and the remember-me label the framework's sign-in form draws.
 */
const css = readFileSync(new URL('../../config/css.ts', import.meta.url), 'utf8')

describe('hover gaps the audit found', () => {
  it('the skip link underlines on hover', () => {
    expect(css).toContain('.phq-skip-link:hover { text-decoration: underline; text-underline-offset: 3px; }')
  })

  it('a label that wraps a checkbox eases and fades on hover', () => {
    expect(css).toContain('label:has(> input[type="checkbox"]) { transition: color 150ms ease-in-out, opacity 150ms ease-in-out; }')
    expect(css).toContain('label:has(> input[type="checkbox"]):hover { opacity: 0.8; }')
  })
})

describe('focus rings on the hero wallpaper', () => {
  const home = readFileSync(new URL('../../resources/data/home-css.ts', import.meta.url), 'utf8')

  it('the pills take a light ring that beats the unlayered site ring', () => {
    expect(home).toContain('.hero-backdrop .cta-pill:focus-visible { outline-color: #f1f2fb !important; }')
  })
})

describe('disabled framework buttons', () => {
  // The reset form's submit stays disabled until an address is typed, and the
  // framework Button's hover shadow fired on it anyway. CI's audit caught it.
  it('lie flat, beating the unlayered hover shadow from inside the layer', () => {
    expect(css).toContain('[data-dashboard-button]:is(:disabled, [aria-disabled="true"]) { box-shadow: none !important; }')
  })
})

describe('the interaction audit itself', () => {
  const ci = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8')
  const audit = readFileSync(new URL('../../scripts/validate-interactions.ts', import.meta.url), 'utf8')

  it('runs in CI, so a control that loses its hover fails the build', () => {
    expect(ci).toContain('run: bun run interactions:validate')
  })

  // ARIA reads an empty aria-current as false. Counting it as current let a
  // control whose binding rendered nothing pass with no hover at all.
  it('treats an empty aria-current as not current', () => {
    expect(audit).toContain('[aria-current]:not([aria-current="false"], [aria-current=""])')
  })
})
