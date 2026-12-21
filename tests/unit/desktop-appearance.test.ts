import { describe, expect, it } from 'bun:test'
import { defaultThemes, desktopAppearance, desktopTheme, paletteFor, themeOptions } from '../../resources/native/desktop/appearance'

describe('ProjectsHQ native desktop appearance', () => {
  it('provides all 41 Rex themes (14 light, 27 dark) with Display P3 chrome', () => {
    const light = themeOptions('light')
    const dark = themeOptions('dark')
    expect(light).toHaveLength(14)
    expect(dark).toHaveLength(27)
    expect(new Set([...light, ...dark].map(o => o.value)).size).toBe(41)
    for (const scheme of ['light', 'dark'] as const) {
      for (const option of themeOptions(scheme)) {
        const theme = desktopTheme(scheme, option.value)
        expect(theme.id).toBe(option.value)
        expect(theme.appearance).toBe(scheme)
        expect(theme.canvas.backgroundColor).toMatch(/^color\(display-p3 /)
        expect(theme.pane.backgroundColor).toMatch(/^color\(display-p3 /)
      }
    }
  })

  it('defaults to ProjectsHQ distinct Merino Light / Ink Meridian pair and preserves board tokens', () => {
    expect(defaultThemes).toEqual({ light: 'merino-light', dark: 'ink-meridian' })
    expect(paletteFor('light', null).id).toBe('merino-light')
    expect(paletteFor('dark', 'missing').id).toBe('ink-meridian')
    const lightLook = desktopAppearance(false, 'merino-light')
    const darkLook = desktopAppearance(true, 'ink-meridian')
    expect(lightLook.canvas).toContain('color(display-p3')
    expect(darkLook.workspace.backgroundColor).toMatch(/^color\(display-p3 /)
    expect(darkLook.priorities.urgent.fg).toMatch(/^color\(display-p3 /)
  })
})
