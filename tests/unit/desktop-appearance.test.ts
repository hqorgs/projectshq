import { afterEach, describe, expect, it } from 'bun:test'
import {
  defaultThemes,
  desktopAppearance,
  desktopTheme,
  labelDot,
  mobileAppearance,
  onAppearanceChange,
  paletteFor,
  projectBadge,
  selectedLook,
  selectedMobileLook,
  selectMobileAppearanceMode,
  selectMobileTheme,
  selectTheme,
  sidebarBadge,
  themeOptions,
} from '../../resources/native/desktop/appearance'
import { destinations } from '../../resources/native/desktop/navigation'
import { projectMark } from '../../resources/shared/project-marks'

function channelLuminance(value: number): number {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
}

function hexLuminance(hex: string): number {
  return [1, 3, 5].reduce(
    (sum, at, i) => sum + channelLuminance(Number.parseInt(hex.slice(at, at + 2), 16) / 255) * [0.2126, 0.7152, 0.0722][i]!,
    0,
  )
}

function contrastRatio(a: string, b: string): number {
  const [low, high] = [hexLuminance(a), hexLuminance(b)].sort((x, y) => x - y)
  return (high! + 0.05) / (low! + 0.05)
}

function installMockStorage(seed: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(seed))
  const g = globalThis as Record<string, any>
  const prevCraft = g.craft
  const calls: string[] = []
  g.craft = {
    storage: {
      getSync: (key: string) => store.get(key) ?? null,
      setSync: (key: string, value: string) => { store.set(key, value) },
    },
    window: {
      setAppearance: (mode: string) => { calls.push(`window:${mode}`) },
    },
  }
  return {
    store,
    calls,
    restore() {
      g.craft = prevCraft
    },
  }
}

let cleanupStorage: (() => void) | null = null
afterEach(() => {
  cleanupStorage?.()
  cleanupStorage = null
})

describe('ProjectsHQ native desktop appearance', () => {
  it('outlines a label dot only where its color would disappear', () => {
    expect(labelDot('#ededed', false).borderWidth).toBe(1)
    expect(labelDot('#ededed', true).borderWidth).toBeUndefined()
    expect(labelDot('#0d1117', true).borderWidth).toBe(1)
    expect(labelDot('#d73a4a', false)).toEqual({ backgroundColor: '#d73a4a' })
    expect(labelDot('red', false)).toEqual({ backgroundColor: 'red' })
  })

  it('provides all 41 Rex themes (14 light, 27 dark) with Display P3 chrome and AA foreground contrast', () => {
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
        expect(contrastRatio(theme.foregroundHex, theme.backgroundHex), `${option.value} fg/bg`).toBeGreaterThanOrEqual(4.5)
        expect(contrastRatio(theme.selectionForegroundHex, theme.selectionBackgroundHex), `${option.value} selection`).toBeGreaterThanOrEqual(4.5)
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
    const mobileLight = mobileAppearance(false, 'merino-light')
    const mobileDark = mobileAppearance(true, 'ink-meridian')
    expect(mobileLight.id).toBe('merino-light')
    expect(mobileDark.id).toBe('ink-meridian')
    expect(mobileLight.primaryBtn.backgroundColor).toBe('#4a52d6')
    expect(mobileDark.primaryBtn.backgroundColor).toBe('#5b63e6')
  })

  it('persists light/dark theme switching, falls back on unknown IDs, and preserves legacy mobile mode on upgrade', () => {
    const mock = installMockStorage({ 'projectshq.mobile.theme': 'dark' })
    cleanupStorage = mock.restore

    // First launch after upgrade preserves the legacy mobile dark choice.
    expect(selectedMobileLook()).toMatchObject({ appearanceMode: 'dark', light: 'merino-light', dark: 'ink-meridian' })

    let notifications = 0
    const stop = onAppearanceChange(() => { notifications += 1 })
    try {
      expect(selectMobileTheme('light', 'glacier-mint')).toBe('glacier-mint')
      expect(selectMobileTheme('dark', 'abyssal-trench')).toBe('abyssal-trench')
      expect(selectMobileAppearanceMode('light')).toBe('light')
      expect(notifications).toBe(3)
      expect(mock.calls).toContain('window:light')
      expect(selectedLook()).toMatchObject({ appearanceMode: 'light', light: 'glacier-mint', dark: 'abyssal-trench' })

      // Unknown or removed palette IDs fall back cleanly to ProjectsHQ defaults.
      mock.store.set('projectshq.desktop.theme.light', 'deleted-theme-id')
      mock.store.set('projectshq.desktop.theme.dark', 'deleted-dark-id')
      expect(selectedLook()).toMatchObject({ light: 'merino-light', dark: 'ink-meridian' })
      expect(selectTheme('dark', 'no-such-palette')).toBe('ink-meridian')
    }
    finally {
      stop()
    }
  })

  it('lights page badges in the app icon\'s indigo on the default themes, and projects as their own icons', () => {
    expect(sidebarBadge('board', 'light', 'merino-light', 'theme')).toMatchObject({ stroke: '#ffffff', screen: { gradientFrom: '#636bff', gradientTo: '#3e46bf' } })
    expect(sidebarBadge('board', 'light', 'peach-veranda', 'theme').screen.gradientFrom).not.toBe('#636bff')
    expect(sidebarBadge('board', 'light', 'merino-light', 'monochrome').screen.gradientFrom).not.toBe('#636bff')
    const bughq = { name: 'BugHQ', color: '#10b981', github_repo_full_name: 'hqorgs/bughq' }
    const badge = projectBadge(bughq, 'light', 'merino-light')
    expect(badge.screen.gradientFrom).toBe(projectMark(bughq).tones.top)
    expect(badge.markup).toBe(projectMark(bughq).markup)
    expect(JSON.stringify(badge.screen.boxShadow)).toContain(projectMark(bughq).tones.edge)
    // The same object each time, so a row that has not changed is not drawn again.
    expect(projectBadge({ ...bughq }, 'light', 'merino-light')).toBe(badge)
    expect(projectBadge(bughq, 'dark', 'ink-meridian')).not.toBe(badge)
    expect(sidebarBadge('board', 'light', 'merino-light', 'theme')).toBe(sidebarBadge('board', 'light', 'merino-light', 'theme'))
    for (const page of destinations)
      expect(sidebarBadge(page.id, 'dark', 'ink-meridian', 'theme').path, page.id).not.toBe(sidebarBadge('project', 'dark', 'ink-meridian', 'theme').path)
  })
})
