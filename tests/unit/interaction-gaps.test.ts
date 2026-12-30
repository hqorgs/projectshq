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
