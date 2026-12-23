import type { DesktopScheme, DesktopSidebarIconMode } from '@stacksjs/stx/native/desktop'
import {
  createDesktopAppearance,
  sidebarIconColor,
  sidebarIconFrameStyle as stxSidebarIconFrameStyle,
  sidebarIconScreenStyle as stxSidebarIconScreenStyle,
  sidebarIconTile as stxSidebarIconTile,
} from '@stacksjs/stx/native/desktop'
import { notifyOtherWindows, readCraftStorage, writeCraftStorage } from '../desktop-sync'

export type Scheme = DesktopScheme

const appearance = createDesktopAppearance({
  storagePrefix: 'projectshq',
  defaults: { light: 'merino-light', dark: 'ink-meridian' },
  readStorage: readCraftStorage,
  writeStorage: writeCraftStorage,
  notifyOtherWindows,
})

export const defaultThemes = appearance.defaults
export const paletteFor = appearance.paletteFor
export const themeOptions = appearance.themeOptions
export const selectedTheme = appearance.selectedTheme
export const selectTheme = appearance.selectTheme
export const desktopTheme = appearance.desktopTheme
export const desktopThemeCss = appearance.cssVariables

// Derives ProjectsHQ's workspace, board, card, and priority surfaces from the
// active Rex.app theme while keeping every AppKit surface crisp in light and dark mode.
export function desktopAppearance(dark: boolean, id?: string | null) {
  const scheme: Scheme = dark ? 'dark' : 'light'
  const rex = appearance.desktopTheme(scheme, id ?? appearance.selectedTheme(scheme))
  const line = rex.stroke
  const lineSubtle = rex.strokeSubtle
  const surface = (backgroundColor: string, borderColor = line) => ({ backgroundColor, borderColor, borderWidth: 1 })
  const panel = surface(rex.surfaceRaised)
  const row = surface(rex.controlHover, lineSubtle)
  return {
    ...rex,
    canvas: `background-color: ${rex.canvas.backgroundColor}`,
    workspace: rex.pane,
    toolbar: { backgroundColor: rex.terminalBackground, borderColor: line },
    inspector: { backgroundColor: rex.surfaceSubtle },
    summary: `background-color: ${rex.surfaceRaised}; border-color: ${line}`,
    panel,
    authCard: {
      ...rex.popover,
      borderWidth: 1,
    },
    authIconFrame: {
      shadowColor: dark ? '#000000' : rex.backgroundHex,
      shadowOffset: { width: 0, height: 3 },
      shadowOpacity: dark ? 0.28 : 0.12,
      shadowRadius: 6,
    },
    authInput: {
      backgroundColor: rex.surfaceSubtle,
    },
    primaryCta: {
      backgroundColor: rex.accentSolid,
      borderColor: rex.accentSolid,
      borderWidth: 1,
      color: rex.accentOnSolid,
    },
    statusDotOnline: { backgroundColor: rex.success },
    statusDotCustom: { backgroundColor: rex.accent },
    mutedHint: { color: rex.contentSecondary },
    form: dark ? panel : surface(rex.surfaceSubtle),
    row,
    line: { borderColor: line },
    lineSubtle: { borderColor: lineSubtle },
    track: { backgroundColor: rex.controlPressed },
    column: { backgroundColor: rex.surfaceSubtle },
    dropColumn: { backgroundColor: rex.accentContainer, borderColor: rex.accent, borderWidth: 1 },
    count: { backgroundColor: rex.controlPressed },
    metadata: { color: rex.contentSecondary },
    chip: surface(rex.surfaceRaised, line),
    popover: rex.popover,
    boardCard: {
      ...surface(rex.surfaceRaised, line),
      shadowColor: '#000000',
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: dark ? 0.0 : 0.04,
      shadowRadius: 1,
    },
    card: surface(rex.surfaceRaised, line),
    item: row,
    selected: surface(rex.accentContainer, rex.accent),
    plain: { backgroundColor: '#00000000', borderColor: '#00000000' },
    link: { color: rex.accent },
    danger: { color: rex.danger },
    warning: { color: rex.warning },
    success: { color: rex.success },
    accent: { color: rex.accent },
    pink: { color: rex.accent },
    error: surface(rex.dangerContainer, rex.danger),
    priorities: {
      urgent: { label: 'Urgent', bg: rex.dangerContainer, fg: rex.danger, icon: 'exclamationmark.square.fill' },
      high: { label: 'High', bg: rex.warningContainer, fg: rex.warning, icon: 'chart.bar.fill' },
      medium: { label: 'Medium', bg: rex.controlHover, fg: rex.contentSecondary, icon: 'chart.bar.fill' },
      low: { label: 'Low', bg: rex.surfaceSubtle, fg: rex.contentSecondary, icon: 'minus' },
    },
  }
}

export const sidebarIconModeOptions = appearance.sidebarIconModeOptions
export const selectedSidebarIconMode = appearance.selectedSidebarIconMode
export const selectSidebarIconMode = appearance.selectSidebarIconMode
export const sidebarIconUri = appearance.sidebarIconUri

export const themeSwatches = appearance.themeSwatches
export const interfaceOptions = appearance.interfaceOptions
export const selectedAppearanceMode = appearance.selectedAppearanceMode
export const selectAppearanceMode = appearance.selectAppearanceMode
export const selectedExtendedPalette = appearance.selectedExtendedPalette
export const selectExtendedPalette = appearance.selectExtendedPalette
export const selectedShortcutHintMode = appearance.selectedShortcutHintMode
export const selectShortcutHintMode = appearance.selectShortcutHintMode
export const selectedTintWindow = appearance.selectedTintWindow
export const selectTintWindow = appearance.selectTintWindow
export const selectedCompactSidebar = appearance.selectedCompactSidebar
export const selectCompactSidebar = appearance.selectCompactSidebar
export const selectedSidebarPosition = appearance.selectedSidebarPosition
export const selectSidebarPosition = appearance.selectSidebarPosition


export const SIDEBAR_ICON_PATHS: Readonly<Record<string, string>> = {
  "board": "M11 11h18v12H11z M17 11v12 M23 11v8",
  "github": "M14 14a7 7 0 0 1 11.5 1 M26 11v4h-4 M26 20a7 7 0 0 1-11.5-1 M14 23v-4h4",
  "inbox": "M11 18l3-7h12l3 7v5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 11 23z M11 18h5l1.5 2.5h5L24 18h5",
  "list": "M12 12h.1 M16 12h12 M12 17h.1 M16 17h12 M12 22h.1 M16 22h12",
  "my-issues": "M20 10a7 7 0 1 0 0 14 7 7 0 1 0 0-14z M20 15.5a2 2 0 1 0 0-4 2 2 0 1 0 0 4z M15.5 22a5 5 0 0 1 9 0",
  "overview": "M12 10h6v5h-6z M22 10h6v5h-6z M12 19h6v5h-6z M22 19h6v5h-6z",
  "project": "M11 13a2 2 0 0 1 2-2h5l3 3h6a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H13a2 2 0 0 1-2-2z M11 16h18",
  "roadmap": "M12 12h16v12H12z M12 16h16 M16 10v3 M24 10v3 M16 20h3",
  "sprints": "M14 24V10 M14 11h12l-2.5 3.5L26 18H14",
  "team": "M16.5 15.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 1 0 0 5z M11 23a5.5 5.5 0 0 1 11 0 M24.5 16a2 2 0 1 0 0-4 M25 23a4.5 4.5 0 0 0-2-3.7",
  "triage": "M11 19h5l1.5 2.5h5L24 19h5v4a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 11 23z M20 9v7 M16.5 13l3.5 3.5 3.5-3.5",
}

export function sidebarIcon(
  id: string,
  scheme: DesktopScheme,
  themeId: string,
  mode?: DesktopSidebarIconMode,
  active = false,
): string {
  const path = SIDEBAR_ICON_PATHS[id]
  return path
    ? appearance.sidebarIconUri(path, scheme, themeId, { mode, active })
    : `bundle://sidebar/${id}.svg`
}

export function sidebarIconPath(id: string): string {
  return SIDEBAR_ICON_PATHS[id] ?? ''
}

const BRAND_TINT_HEX = '#0284c7'
const DEFAULT_LIGHT_ID = 'merino-light'
const DEFAULT_DARK_ID = 'ink-meridian'

export function sidebarIconFrameStyle(
  scheme: DesktopScheme,
  _themeId?: string,
  _mode?: DesktopSidebarIconMode,
  active = false,
): Record<string, unknown> {
  return stxSidebarIconFrameStyle(scheme, active)
}

export function sidebarIconScreenStyle(
  scheme: DesktopScheme,
  themeId: string,
  mode?: DesktopSidebarIconMode,
  active = false,
): Record<string, unknown> {
  const resolvedMode = mode ?? appearance.selectedSidebarIconMode()
  const palette = appearance.paletteFor(scheme, themeId)
  const isDefault = palette.id === DEFAULT_LIGHT_ID || palette.id === DEFAULT_DARK_ID
  return stxSidebarIconScreenStyle(scheme, palette, {
    mode: resolvedMode,
    active,
    tintHex: resolvedMode === 'theme' && isDefault ? BRAND_TINT_HEX : undefined,
  })
}

export function sidebarIconStroke(
  scheme: DesktopScheme,
  themeId: string,
  mode?: DesktopSidebarIconMode,
  _active = false,
): string {
  const resolvedMode = mode ?? appearance.selectedSidebarIconMode()
  if (resolvedMode === 'rex-green')
    return '#a3efa1'
  if (resolvedMode === 'monochrome')
    return '#f1f5f9'
  const palette = appearance.paletteFor(scheme, themeId)
  if (palette.id === DEFAULT_LIGHT_ID || palette.id === DEFAULT_DARK_ID)
    return '#ffffff'
  return sidebarIconColor(palette, resolvedMode)
}

export function sidebarIconTile(scheme: DesktopScheme, themeId?: string): string {
  const resolvedMode = appearance.selectedSidebarIconMode()
  if (resolvedMode === 'rex-green' || resolvedMode === 'monochrome')
    return '#3b3e45'
  const palette = themeId ? appearance.paletteFor(scheme, themeId) : undefined
  if (palette && (palette.id === DEFAULT_LIGHT_ID || palette.id === DEFAULT_DARK_ID))
    return BRAND_TINT_HEX
  return stxSidebarIconTile(scheme, palette)
}
