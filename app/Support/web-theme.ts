import type { DesktopScheme, DesktopThemeSwatch, RexDesktopPalette } from '@stacksjs/stx/native/desktop'
import { env } from '@stacksjs/env'
import { paletteFor, themeOptions, themeSwatches } from '@stacksjs/stx/native/desktop'

/**
 * Shared Rex theme catalog for ProjectsHQ's web dashboard and auth views
 * (hqorgs/projectshq#1, coordinated with hqorgs/bughq#65).
 *
 * stx ships the 41 Rex palettes (14 light, 27 dark). Every HQ app offers the
 * same catalog and differs only in its default pair. ProjectsHQ opens with
 * Merino Light in light mode and Ink Meridian in dark mode, matching
 * `resources/native/desktop/appearance.ts` (enforced by unit tests).
 *
 * Selections are stored in two cookies (one per scheme) so SSR renders the
 * active palette before first paint. The color-mode toggle still decides
 * whether the light or dark palette is active.
 */
export const THEME_DEFAULTS = { light: 'merino-light', dark: 'ink-meridian' } as const

export const THEME_COOKIES: Record<DesktopScheme, string> = {
  light: 'projectshq_theme_light',
  dark: 'projectshq_theme_dark',
}

/** One year, in seconds. Display preference only, not a session credential. */
export const THEME_COOKIE_MAX_AGE = 60 * 60 * 24 * 365

/**
 * ProjectsHQ's indigo brand accents applied on the default light/dark themes
 * only, matching `resources/native/desktop/appearance.ts`. Any other chosen
 * Rex theme keeps its own native accent color.
 */
const BRAND_DEFAULTS: Record<DesktopScheme, {
  accent: string
  accentHover: string
  accentInk: string
  accentSoft: string
  accentText: string
}> = {
  light: {
    accent: '#4a52d6',
    accentHover: '#3e46bf',
    accentInk: '#ffffff',
    accentSoft: 'rgba(74, 82, 214, 0.13)',
    accentText: '#3e46bf',
  },
  dark: {
    accent: '#5b63e6',
    accentHover: '#636bff',
    accentInk: '#ffffff',
    accentSoft: 'rgba(99, 107, 255, 0.24)',
    accentText: '#a3a9ff',
  },
}

const KNOWN: Record<DesktopScheme, Set<string>> = {
  light: new Set(themeOptions('light').map(o => o.value)),
  dark: new Set(themeOptions('dark').map(o => o.value)),
}

export type ThemeCookieSource =
  | Record<string, string | undefined>
  | { cookie?: (name: string) => string | undefined }
  | undefined

/** Extract the light/dark theme cookies from a cookie map or STX requestContext. */
export function readThemeCookies(source: ThemeCookieSource): Record<string, string | undefined> {
  if (!source)
    return {}
  if (typeof (source as { cookie?: unknown }).cookie === 'function') {
    const get = (source as { cookie: (name: string) => string | undefined }).cookie
    return {
      [THEME_COOKIES.light]: get(THEME_COOKIES.light),
      [THEME_COOKIES.dark]: get(THEME_COOKIES.dark),
    }
  }
  return source as Record<string, string | undefined>
}

/** Parse a raw HTTP `Cookie` header string into a key-value map. */
export function parseCookieHeader(header: string | null | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  if (!header)
    return out
  for (const part of header.split(';')) {
    const idx = part.indexOf('=')
    if (idx <= 0)
      continue
    const key = part.slice(0, idx).trim()
    const raw = part.slice(idx + 1).trim()
    if (!key)
      continue
    try {
      out[key] = decodeURIComponent(raw)
    }
    catch {
      out[key] = raw
    }
  }
  return out
}

/** True when `id` is a valid catalog theme for `scheme`. */
export function isThemeId(scheme: DesktopScheme, id: unknown): id is string {
  return typeof id === 'string' && KNOWN[scheme].has(id)
}

/** Resolve light/dark theme IDs from cookies, falling back cleanly to defaults. */
export function resolveThemeIds(source: ThemeCookieSource): Record<DesktopScheme, string> {
  const cookies = readThemeCookies(source)
  const light = cookies[THEME_COOKIES.light]
  const dark = cookies[THEME_COOKIES.dark]
  return {
    light: isThemeId('light', light) ? light : THEME_DEFAULTS.light,
    dark: isThemeId('dark', dark) ? dark : THEME_DEFAULTS.dark,
  }
}

/** Resolved palette for one scheme, with ProjectsHQ indigo on the default pair. */
export function webPalette(scheme: DesktopScheme, id: string): RexDesktopPalette {
  const p = paletteFor(scheme, id, THEME_DEFAULTS)
  if (p.id === THEME_DEFAULTS[scheme]) {
    const brand = BRAND_DEFAULTS[scheme]
    return {
      ...p,
      accent: brand.accentText,
      accentSolid: brand.accent,
      accentOnSolid: brand.accentInk,
      accentContainer: brand.accentSoft,
    }
  }
  return p
}

/** Map a Rex palette onto ProjectsHQ's `config/css.ts` custom properties. */
export function themeTokens(p: RexDesktopPalette): Record<string, string> {
  const dark = p.appearance === 'dark'
  const isDefault = p.id === THEME_DEFAULTS[p.appearance]
  const accent = isDefault ? BRAND_DEFAULTS[p.appearance].accent : p.accentSolid
  const accentHover = isDefault
    ? BRAND_DEFAULTS[p.appearance].accentHover
    : `color-mix(in oklab, ${p.accentSolid} 88%, ${dark ? 'white' : 'black'})`
  const accentInk = isDefault ? BRAND_DEFAULTS[p.appearance].accentInk : p.accentOnSolid
  const accentSoft = isDefault
    ? BRAND_DEFAULTS[p.appearance].accentSoft
    : p.accentContainer
  const accentText = isDefault ? BRAND_DEFAULTS[p.appearance].accentText : p.accent
  const selected = `color-mix(in srgb, ${accent} ${dark ? 16 : 10}%, transparent)`
  const selectedBorder = `color-mix(in srgb, ${accent} ${dark ? 48 : 36}%, transparent)`
  const border2 = `color-mix(in srgb, ${p.strokeSubtle} 65%, transparent)`
  const text3 = `color-mix(in oklab, ${p.contentSecondary} 82%, ${p.terminalBackground})`
  const panel2 = p.surfaceSubtle
  const shadowPopover = dark
    ? '0 18px 48px -12px rgba(0, 0, 0, 0.65), 0 0 0 1px rgba(255, 255, 255, 0.08)'
    : '0 12px 32px -8px rgba(15, 23, 42, 0.14), 0 0 0 1px rgba(15, 23, 42, 0.06)'

  return {
    'color-scheme': p.appearance,
    '--bg': p.paneBackground || p.terminalBackground,
    '--sidebar-bg': p.sidebarBackground || p.surfaceSubtle,
    '--panel': p.surfaceRaised,
    '--panel-2': panel2,
    '--hover': p.controlHover,
    '--selected': selected,
    '--selected-border': selectedBorder,
    '--border': p.strokeSubtle,
    '--border-2': border2,
    '--text': p.content,
    '--text-2': p.contentSecondary,
    '--text-3': text3,
    '--accent': accent,
    '--accent-hover': accentHover,
    '--accent-ink': accentInk,
    '--accent-soft': accentSoft,
    '--accent-text': accentText,
    '--ok': p.success,
    '--warn': p.warning,
    '--danger': p.danger,
    '--shadow-popover': shadowPopover,
    '--stx-panel': p.surfaceRaised,
    '--stx-surface': panel2,
    '--stx-line': p.strokeSubtle,
    '--stx-fg': p.content,
    '--stx-fg-muted': p.contentSecondary,
    '--stx-accent': accent,
    '--stx-accent-solid': accent,
    '--stx-accent-solid-hover': accentHover,
    '--stx-accent-ink': accentInk,
    '--stx-accent-soft': accentSoft,
    '--stx-accent-soft-ink': accentText,
    '--stx-link': accentText,
    '--stx-link-hover': accentHover,
    '--stx-danger': p.danger,
    '--stx-danger-bg': p.dangerContainer,
    '--stx-danger-line': `color-mix(in srgb, ${p.danger} 30%, transparent)`,
  }
}

function block(selector: string, tokens: Record<string, string>): string {
  const body = Object.entries(tokens).map(([k, v]) => `${k}: ${v};`).join(' ')
  return `${selector} { ${body} }`
}

/**
 * Unlayered stylesheet overriding the preflight palette under the same four
 * selectors `config/css.ts` uses, so system mode and explicit light/dark mode
 * toggles both paint cleanly on first frame.
 */
export function themeCss(ids: Record<DesktopScheme, string>): string {
  const light = themeTokens(webPalette('light', ids.light))
  const dark = themeTokens(webPalette('dark', ids.dark))
  return [
    block(':root', light),
    `@media (prefers-color-scheme: dark) { ${block(':root', dark)} }`,
    block(':root[data-theme="dark"]', dark),
    block(':root[data-theme="light"]', light),
  ].join('\n')
}

export interface ThemeHead {
  meta: { 'name': string, 'content': string, 'media'?: string, 'data-stx-theme-meta': '1' }[]
}

/** Browser chrome `theme-color` hex values for the resolved light/dark pair. */
export function themeMetaColors(source: ThemeCookieSource): Record<DesktopScheme, string> {
  const ids = resolveThemeIds(source)
  return {
    light: paletteFor('light', ids.light, THEME_DEFAULTS).backgroundHex,
    dark: paletteFor('dark', ids.dark, THEME_DEFAULTS).backgroundHex,
  }
}

/**
 * First `useHead()` call on every app page (stx#2364): marks the color-scheme
 * and theme-color metas with `data-stx-theme-meta="1"` so stx does not prepend
 * default white/black metas ahead of the active Rex palette.
 */
export function themeHead(source: ThemeCookieSource): ThemeHead {
  const colors = themeMetaColors(source)
  return {
    meta: [
      { 'name': 'color-scheme', 'content': 'dark light', 'data-stx-theme-meta': '1' },
      { 'name': 'theme-color', 'content': colors.light, 'media': '(prefers-color-scheme: light)', 'data-stx-theme-meta': '1' },
      { 'name': 'theme-color', 'content': colors.dark, 'media': '(prefers-color-scheme: dark)', 'data-stx-theme-meta': '1' },
    ],
  }
}

/** Inline `<style>` tag rendered server-side before first paint via `{!! !!}`. */
export function themeStyleTag(source: ThemeCookieSource): string {
  return `<style data-projectshq-theme>${themeCss(resolveThemeIds(source))}</style>`
}

export interface ThemeCard {
  id: string
  name: string
  scheme: DesktopScheme
  isDefault: boolean
  isOn: boolean
  cls: string
  pressed: 'true' | 'false'
  style: string
}

/** Swatch card metadata for one scheme (14 light or 27 dark), default first. */
export function themeCards(scheme: DesktopScheme, selected: string): ThemeCard[] {
  return themeSwatches(scheme, THEME_DEFAULTS).map((s: DesktopThemeSwatch) => {
    const accent = s.id === THEME_DEFAULTS[scheme] ? BRAND_DEFAULTS[scheme].accent : s.accentSolid
    return {
      id: s.id,
      name: s.name,
      scheme,
      isDefault: s.isDefault,
      isOn: s.id === selected,
      cls: s.id === selected ? 'theme-card is-on' : 'theme-card',
      pressed: s.id === selected ? 'true' : 'false',
      style: `--sw-bg: ${s.backgroundHex}; --sw-ink: ${s.foregroundHex}; --sw-accent: ${accent}; --sw-a: ${s.ansi[1] ?? accent}; --sw-b: ${s.ansi[2] ?? accent}; --sw-c: ${s.ansi[4] ?? accent};`,
    }
  })
}

/** Build the `Set-Cookie` header value storing `id` for `scheme`. */
export function themeCookie(scheme: DesktopScheme, id: string, secure: boolean): string {
  return `${THEME_COOKIES[scheme]}=${encodeURIComponent(id)}; Path=/; Max-Age=${THEME_COOKIE_MAX_AGE}; SameSite=Lax${secure ? '; Secure' : ''}`
}

/**
 * Same-origin guard for cookie-backed preference writes. Accepts requests with
 * no `Origin` header (curl, server-to-server, same-origin form navigations) and
 * rejects cross-site origins not matching `APP_URL`, `APP_DOMAIN`, or request host.
 */
export function isSameOrigin(request: { url?: string, headers?: { get?: (name: string) => string | null } }): boolean {
  const origin = request.headers?.get?.('origin')
  if (!origin)
    return true

  let originHost: string
  try {
    originHost = new URL(origin).host
  }
  catch {
    return false
  }

  const allowed = new Set<string>()
  for (const configured of [env.APP_URL, env.APP_DOMAIN]) {
    const raw = String(configured ?? '').trim()
    if (!raw)
      continue
    try {
      allowed.add(new URL(raw.includes('://') ? raw : `https://${raw}`).host)
    }
    catch {}
  }

  if (request.url) {
    try {
      allowed.add(new URL(request.url).host)
    }
    catch {}
  }

  const forwardedHost = request.headers?.get?.('x-forwarded-host') || request.headers?.get?.('host')
  if (forwardedHost)
    allowed.add(forwardedHost.trim())

  for (const host of [...allowed])
    allowed.add(host.startsWith('www.') ? host.slice(4) : `www.${host}`)

  return allowed.has(originHost)
}

/** Validate a relative same-origin redirect path (refuses protocol-relative or absolute URLs). */
export function safeThemeRedirect(raw: unknown, fallback = '/dashboard'): string {
  const value = typeof raw === 'string' ? raw.trim() : ''
  if (!value || !value.startsWith('/') || value.startsWith('//') || /[\r\n\\]/.test(value))
    return fallback
  return value
}
