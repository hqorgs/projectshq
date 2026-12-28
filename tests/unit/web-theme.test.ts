import { describe, expect, test } from 'bun:test'
import SaveThemeAction from '../../app/Actions/Me/SaveThemeAction'
import {
  isThemeId,
  parseCookieHeader,
  resolveThemeIds,
  safeThemeRedirect,
  THEME_COOKIES,
  THEME_DEFAULTS,
  themeCards,
  themeCookie,
  themeCss,
  themeHead,
  themeMetaColors,
  themeStyleTag,
  webPalette,
} from '../../app/Support/web-theme'
import { defaultThemes } from '../../resources/native/desktop/appearance'

describe('ProjectsHQ web Rex theme catalog', () => {
  test('keeps web defaults strictly aligned with desktop appearance.ts', () => {
    expect(THEME_DEFAULTS).toEqual(defaultThemes)
    expect(THEME_DEFAULTS).toEqual({ light: 'merino-light', dark: 'ink-meridian' })
  })

  test('exposes all 41 Rex themes (14 light, 27 dark) with ProjectsHQ defaults first', () => {
    const light = themeCards('light', THEME_DEFAULTS.light)
    const dark = themeCards('dark', THEME_DEFAULTS.dark)
    expect(light).toHaveLength(14)
    expect(dark).toHaveLength(27)
    expect(light[0]?.id).toBe('merino-light')
    expect(light[0]?.isDefault).toBe(true)
    expect(light[0]?.isOn).toBe(true)
    expect(dark[0]?.id).toBe('ink-meridian')
    expect(dark[0]?.isDefault).toBe(true)
    expect(dark[0]?.isOn).toBe(true)
  })

  test('applies ProjectsHQ indigo only on default themes and preserves other Rex accents', () => {
    expect(webPalette('light', 'merino-light').accentSolid).toBe('#4a52d6')
    expect(webPalette('dark', 'ink-meridian').accentSolid).toBe('#5b63e6')
    expect(webPalette('light', 'glacier-mint').accentSolid).not.toBe('#4a52d6')
    expect(webPalette('dark', 'abyssal-trench').accentSolid).not.toBe('#5b63e6')
  })

  test('falls back cleanly to defaults for missing or invalid theme cookies', () => {
    expect(resolveThemeIds(undefined)).toEqual(THEME_DEFAULTS)
    expect(resolveThemeIds({ [THEME_COOKIES.light]: 'ink-meridian', [THEME_COOKIES.dark]: 'not-a-theme' })).toEqual(THEME_DEFAULTS)
    expect(resolveThemeIds({ [THEME_COOKIES.light]: 'glacier-mint', [THEME_COOKIES.dark]: 'abyssal-trench' })).toEqual({
      light: 'glacier-mint',
      dark: 'abyssal-trench',
    })
    expect(isThemeId('light', 'merino-light')).toBe(true)
    expect(isThemeId('light', 'ink-meridian')).toBe(false)
    expect(isThemeId('dark', 'ink-meridian')).toBe(true)
  })

  test('emits data-stx-theme-meta head tags and unlayered CSS overrides for SSR first paint', () => {
    const cookies = { [THEME_COOKIES.light]: 'glacier-mint', [THEME_COOKIES.dark]: 'abyssal-trench' }
    const head = themeHead(cookies)
    const colors = themeMetaColors(cookies)
    expect(head.meta).toHaveLength(3)
    for (const meta of head.meta)
      expect(meta['data-stx-theme-meta']).toBe('1')
    expect(head.meta.find(m => m.media === '(prefers-color-scheme: light)')?.content).toBe(colors.light)
    expect(head.meta.find(m => m.media === '(prefers-color-scheme: dark)')?.content).toBe(colors.dark)

    const style = themeStyleTag(cookies)
    expect(style).toStartWith('<style data-projectshq-theme>')
    expect(style).toContain(':root[data-theme="dark"]')
    expect(style).toContain(':root[data-theme="light"]')
    expect(themeCss(resolveThemeIds(cookies))).toContain('--sidebar-bg:')
  })

  test('parses cookies, formats Set-Cookie flags, and sanitizes redirect paths', () => {
    expect(parseCookieHeader('a=1; projectshq_theme_dark=abyssal-trench')).toEqual({
      a: '1',
      projectshq_theme_dark: 'abyssal-trench',
    })
    expect(themeCookie('light', 'glacier-mint', true)).toContain('Secure')
    expect(themeCookie('light', 'glacier-mint', false)).not.toContain('Secure')
    expect(safeThemeRedirect('/dashboard?team=2')).toBe('/dashboard?team=2')
    expect(safeThemeRedirect('https://evil.example')).toBe('/dashboard')
    expect(safeThemeRedirect('//evil.example')).toBe('/dashboard')
  })

  test('SaveThemeAction enforces same-origin, validates themes, and supports JSON and form POSTs', async () => {
    const forbidden = await SaveThemeAction.handle({
      url: 'https://projectshq.org/api/theme',
      headers: new Headers({ origin: 'https://evil.example', host: 'projectshq.org' }),
      jsonBody: { scheme: 'light', theme: 'glacier-mint' },
    } as never) as Response
    expect(forbidden.status).toBe(403)

    const invalid = await SaveThemeAction.handle({
      url: 'https://projectshq.org/api/theme',
      headers: new Headers({ origin: 'https://projectshq.org', host: 'projectshq.org', accept: 'application/json' }),
      jsonBody: { scheme: 'light', theme: 'abyssal-trench' },
    } as never) as Response
    expect(invalid.status).toBe(422)

    const okJson = await SaveThemeAction.handle({
      url: 'https://projectshq.org/api/theme',
      headers: new Headers({
        'origin': 'https://projectshq.org',
        'host': 'projectshq.org',
        'accept': 'application/json',
        'content-type': 'application/json',
      }),
      jsonBody: { scheme: 'dark', theme: 'abyssal-trench' },
    } as never) as Response
    expect(okJson.status).toBe(200)
    expect(okJson.headers.get('set-cookie')).toContain('projectshq_theme_dark=abyssal-trench')
    expect(okJson.headers.get('set-cookie')).toContain('Secure')
    const payload = await okJson.json() as { ok: boolean, theme: string, ids: { light: string, dark: string }, css: string }
    expect(payload.ok).toBe(true)
    expect(payload.theme).toBe('abyssal-trench')
    expect(payload.ids).toEqual({ light: 'merino-light', dark: 'abyssal-trench' })
    expect(payload.css).toContain(':root[data-theme="dark"]')

    const okForm = await SaveThemeAction.handle({
      url: 'http://localhost:3000/api/theme',
      headers: new Headers({ origin: 'http://localhost:3000', host: 'localhost:3000' }),
      get: (key: string) => ({ scheme: 'light', theme: 'glacier-mint', redirect: '/login' })[key],
    } as never) as Response
    expect(okForm.status).toBe(303)
    expect(okForm.headers.get('location')).toBe('/login')
    expect(okForm.headers.get('set-cookie')).toContain('projectshq_theme_light=glacier-mint')
    expect(okForm.headers.get('set-cookie')).not.toContain('Secure')
  })
})
