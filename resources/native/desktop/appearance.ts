import type { DesktopScheme } from '@stacksjs/stx/native/desktop'
import { createDesktopAppearance } from '@stacksjs/stx/native/desktop'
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
    workspace: { ...rex.pane, borderColor: line, borderWidth: 1 },
    toolbar: { backgroundColor: rex.terminalBackground, borderColor: line },
    inspector: { backgroundColor: rex.surfaceSubtle },
    summary: `background-color: ${rex.surfaceRaised}; border-color: ${line}`,
    panel,
    authCard: {
      ...surface(rex.surfaceRaised, line),
      shadowColor: '#000000',
      shadowOffset: { width: 0, height: 14 },
      shadowOpacity: dark ? 0.52 : 0.10,
      shadowRadius: 28,
    },
    authIconFrame: {
      shadowColor: dark ? '#000000' : rex.backgroundHex,
      shadowOffset: { width: 0, height: 6 },
      shadowOpacity: dark ? 0.45 : 0.20,
      shadowRadius: 14,
    },
    authInput: {
      backgroundColor: rex.surfaceSubtle,
    },
    primaryCta: {
      backgroundColor: rex.accentSolid,
      borderColor: rex.accent,
      borderWidth: 1,
      color: rex.accentOnSolid,
      shadowColor: '#000000',
      shadowOffset: { width: 0, height: 3 },
      shadowOpacity: dark ? 0.34 : 0.18,
      shadowRadius: 10,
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
