import type {
  DesktopAppearanceMode,
  DesktopBadgeTones,
  DesktopInterfacePrefs,
  DesktopScheme,
  DesktopSidebarBadge,
  DesktopSidebarIconMode,
} from '@stacksjs/stx/native/desktop'
import { createDesktopAppearance, createDesktopInterface, dressDesktopTheme } from '@stacksjs/stx/native/desktop'
import { appAppearance, notifyOtherWindows, readCraftStorage, writeCraftStorage } from '../desktop-sync'

export type Scheme = DesktopScheme

const io = {
  storagePrefix: 'projectshq',
  readStorage: readCraftStorage,
  writeStorage: writeCraftStorage,
  notifyOtherWindows,
}

/** The app icon's indigo, from its lit top edge to its deep corner. */
const INDIGO: Readonly<Record<DesktopScheme, DesktopBadgeTones>> = {
  light: { top: '#636bff', middle: '#4a52d6', bottom: '#3e46bf', edge: '#242b75' },
  dark: { top: '#5f67f2', middle: '#464ecb', bottom: '#3941ab', edge: '#1b2057' },
}

const appearance = createDesktopAppearance({
  ...io,
  defaults: { light: 'merino-light', dark: 'ink-meridian' },
  surfaces: 'wash',
  brand: {
    badge: INDIGO,
    colors: {
      light: { accent: '#3e46bf', accentSolid: '#4a52d6', accentOnSolid: '#ffffff', accentContainer: '#636bff1f', accentBorder: '#636bff52' },
      dark: { accent: '#a3a9ff', accentSolid: '#5b63e6', accentOnSolid: '#ffffff', accentContainer: '#636bff38', accentBorder: '#8b92ff66' },
    },
  },
})

export const shell = createDesktopInterface({
  ...io,
  sidebarPosition: { selected: appearance.selectedSidebarPosition, select: appearance.selectSidebarPosition },
})

export const defaultThemes = appearance.defaults
export const paletteFor = appearance.paletteFor
export const themeOptions = appearance.themeOptions
export const themeSwatches = appearance.themeSwatches
export const selectTheme = appearance.selectTheme
export const desktopTheme = appearance.desktopTheme
export const desktopThemeCss = appearance.cssVariables
export const interfaceOptions = appearance.interfaceOptions
export const sidebarIconModeOptions = appearance.sidebarIconModeOptions
export const selectSidebarIconMode = appearance.selectSidebarIconMode
export const selectShortcutHintMode = appearance.selectShortcutHintMode
export const selectTintWindow = appearance.selectTintWindow
export const selectCompactSidebar = appearance.selectCompactSidebar
export const selectedLook = appearance.look
export const lookFromMessage = appearance.lookFromMessage

/** How the window is dressed around its theme. */
export type WindowDress = Pick<DesktopInterfacePrefs, 'style' | 'paneMaterial'> & { tint: boolean }

const PLAIN_DRESS: WindowDress = { style: 'glass', paneMaterial: 'glass', tint: true }

/** ProjectsHQ's board, card and priority surfaces, derived from the chosen theme. */
export function desktopAppearance(dark: boolean, id?: string | null, dress: WindowDress = PLAIN_DRESS) {
  const scheme: Scheme = dark ? 'dark' : 'light'
  const rex = dressDesktopTheme(appearance.desktopTheme(scheme, id ?? appearance.selectedTheme(scheme)), scheme, dress)
  const wash = (surface: { backgroundColor: string }) => ({ backgroundColor: surface.backgroundColor, borderColor: 'transparent' })
  const panel = wash(rex.card)
  const row = wash(rex.field)
  // A card on a board or in a menu sits above the page: solid, with a hairline.
  const raised = { backgroundColor: rex.surfaceRaised, borderColor: rex.strokeSubtle, borderWidth: 1 }
  return {
    ...rex,
    bar: rex.line,
    inspector: wash(rex.card),
    panel,
    form: panel,
    row,
    item: rex.plain,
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
    authInput: { backgroundColor: rex.surfaceSubtle, borderColor: rex.strokeSubtle, borderWidth: 1, borderRadius: 6, paddingHorizontal: 7 },
    primaryCta: { ...rex.primary, ...rex.onPrimary, borderRadius: 6 },
    mutedHint: { color: rex.contentSecondary },
    lineSubtle: rex.line,
    column: panel,
    dropColumn: { ...rex.selected, borderWidth: 1 },
    count: rex.track,
    metadata: { color: rex.contentSecondary },
    chip: wash(rex.button),
    boardCard: {
      ...raised,
      shadowColor: '#000000',
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: dark ? 0 : 0.05,
      shadowRadius: 1.5,
    },
    card: raised,
    selected: { ...rex.selected, borderWidth: 1 },
    danger: { color: rex.danger },
    warning: { color: rex.warning },
    success: { color: rex.success },
    accent: { color: rex.accent },
    error: { backgroundColor: rex.dangerContainer, borderColor: 'transparent' },
    notice: { backgroundColor: rex.warningContainer, borderColor: 'transparent' },
    priorities: {
      urgent: { label: 'Urgent', bg: rex.dangerContainer, fg: rex.danger, icon: 'exclamationmark.square.fill' },
      high: { label: 'High', bg: rex.warningContainer, fg: rex.warning, icon: 'chart.bar.fill' },
      medium: { label: 'Medium', bg: rex.controlHover, fg: rex.contentSecondary, icon: 'chart.bar.fill' },
      low: { label: 'Low', bg: rex.controlHover, fg: rex.contentSecondary, icon: 'minus' },
    },
  }
}

/** A label's dot, outlined when its color would disappear into the chip behind it. */
export function labelDot(color: string, dark: boolean): Record<string, string | number> {
  const hex = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(color.trim())
  if (!hex)
    return { backgroundColor: color }
  const [red, green, blue] = hex.slice(1).map(part => Number.parseInt(part, 16) / 255) as [number, number, number]
  const brightness = 0.299 * red + 0.587 * green + 0.114 * blue
  const lost = dark ? brightness < 0.24 : brightness > 0.86
  return lost ? { backgroundColor: color, borderWidth: 1, borderColor: dark ? '#8b8f9c' : '#8d929e' } : { backgroundColor: color }
}

const ICON_VIEW_BOX = '8 5 24 24'

const SIDEBAR_ICON_PATHS: Readonly<Record<string, string>> = {
  'board': 'M11 11h18v12H11z M17 11v12 M23 11v8',
  'github': 'M14 14a7 7 0 0 1 11.5 1 M26 11v4h-4 M26 20a7 7 0 0 1-11.5-1 M14 23v-4h4',
  'inbox': 'M11 18l3-7h12l3 7v5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 11 23z M11 18h5l1.5 2.5h5L24 18h5',
  'list': 'M12 12h.1 M16 12h12 M12 17h.1 M16 17h12 M12 22h.1 M16 22h12',
  'my-issues': 'M20 10a7 7 0 1 0 0 14 7 7 0 1 0 0-14z M20 15.5a2 2 0 1 0 0-4 2 2 0 1 0 0 4z M15.5 22a5 5 0 0 1 9 0',
  'overview': 'M12 10h6v5h-6z M22 10h6v5h-6z M12 19h6v5h-6z M22 19h6v5h-6z',
  'project': 'M11 13a2 2 0 0 1 2-2h5l3 3h6a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2H13a2 2 0 0 1-2-2z M11 16h18',
  'roadmap': 'M12 12h16v12H12z M12 16h16 M16 10v3 M24 10v3 M16 20h3',
  'sprints': 'M14 24V10 M14 11h12l-2.5 3.5L26 18H14',
  'team': 'M16.5 15.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 1 0 0 5z M11 23a5.5 5.5 0 0 1 11 0 M24.5 16a2 2 0 1 0 0-4 M25 23a4.5 4.5 0 0 0-2-3.7',
  'triage': 'M11 19h5l1.5 2.5h5L24 19h5v4a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 11 23z M20 9v7 M16.5 13l3.5 3.5 3.5-3.5',
}

/** A page's badge, in the brand's indigo on the default themes. */
export function sidebarBadge(page: string, scheme: Scheme, themeId: string, mode: DesktopSidebarIconMode): DesktopSidebarBadge {
  return appearance.sidebarBadge(SIDEBAR_ICON_PATHS[page] ?? SIDEBAR_ICON_PATHS.project!, scheme, themeId, { mode, viewBox: ICON_VIEW_BOX, strokeWidth: 2 })
}

/** A project's badge: a graphite folder in the project's own color. */
export function projectBadge(color: string | null | undefined, scheme: Scheme, themeId: string): DesktopSidebarBadge {
  const badge = sidebarBadge('project', scheme, themeId, 'monochrome')
  return color ? { ...badge, stroke: color } : badge
}

/** Pins the whole app, its menus and materials included, to Light or Dark, or follows macOS again. */
export async function chooseAppearanceMode(mode: DesktopAppearanceMode): Promise<boolean> {
  if (await appAppearance(mode) !== mode)
    return false
  appearance.selectAppearanceMode(mode)
  return true
}

/**
 * Settles the two places an appearance is kept: the host's own preference, which
 * older versions of Settings wrote alone, and the choice every window reads.
 * Resolves to the host's when a window should take it over, otherwise to null.
 */
export async function settleAppearanceMode(): Promise<DesktopAppearanceMode | null> {
  const native = await appAppearance()
  const chosen = appearance.selectedAppearanceMode()
  if (!native || native === chosen)
    return null
  if (chosen === 'system')
    return appearance.selectAppearanceMode(native)
  await appAppearance(chosen)
  return null
}
