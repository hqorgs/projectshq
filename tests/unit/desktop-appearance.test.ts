import { describe, expect, it } from 'bun:test'
import { defaultThemes, desktopAppearance, desktopTheme, labelDot, paletteFor, projectBadge, sidebarBadge, themeOptions } from '../../resources/native/desktop/appearance'
import { destinations } from '../../resources/native/desktop/navigation'

describe('ProjectsHQ native desktop appearance', () => {
  it('outlines a label dot only where its color would disappear', () => {
    expect(labelDot('#ededed', false).borderWidth).toBe(1)
    expect(labelDot('#ededed', true).borderWidth).toBeUndefined()
    expect(labelDot('#0d1117', true).borderWidth).toBe(1)
    expect(labelDot('#d73a4a', false)).toEqual({ backgroundColor: '#d73a4a' })
    expect(labelDot('red', false)).toEqual({ backgroundColor: 'red' })
  })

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
    expect(lightLook.canvas.backgroundColor).toMatch(/^color\(display-p3 /)
    expect(darkLook.pane.backgroundColor).toMatch(/^color\(display-p3 /)
    expect(darkLook.priorities.urgent.fg).toMatch(/^color\(display-p3 /)
  })

  it('lights page badges in the app icon\'s indigo on the default themes, and projects in their own color', () => {
    expect(sidebarBadge('board', 'light', 'merino-light', 'theme')).toMatchObject({ stroke: '#ffffff', screen: { gradientFrom: '#636bff', gradientTo: '#3e46bf' } })
    expect(sidebarBadge('board', 'light', 'peach-veranda', 'theme').screen.gradientFrom).not.toBe('#636bff')
    expect(sidebarBadge('board', 'light', 'merino-light', 'monochrome').screen.gradientFrom).not.toBe('#636bff')
    expect(projectBadge('#10b981', 'dark', 'ink-meridian').stroke).toBe('#10b981')
    expect(projectBadge(null, 'dark', 'ink-meridian').stroke).toBe('#f1f5f9')
    expect(projectBadge('#1d4ed8', 'light', 'merino-light').stroke).toMatch(/^#(?!1d4ed8)[\da-f]{6}$/)
    expect(projectBadge('#ef4444', 'light', 'merino-light').stroke).toBe('#ef4444')
    expect(projectBadge('tomato', 'light', 'merino-light').stroke).toBe('tomato')
    for (const page of destinations)
      expect(sidebarBadge(page.id, 'dark', 'ink-meridian', 'theme').path, page.id).not.toBe(projectBadge(null, 'dark', 'ink-meridian').path)
  })
})
