import type {
  DesktopAppearanceMode,
  DesktopBadgeTones,
  DesktopInterfacePrefs,
  DesktopScheme,
  DesktopSidebarBadge,
  DesktopSidebarIconMode,
} from '@stacksjs/stx/native/desktop'
import { createDesktopAppearance, createDesktopInterface, dressDesktopTheme } from '@stacksjs/stx/native/desktop'
import type { MarkedProject, ProjectMark } from '../../shared/project-marks'
import { projectMark } from '../../shared/project-marks'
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
  // chooseAppearanceMode and settleAppearanceMode await craft.desktop.appearance directly so rejected writes can roll back.
  hostAppearance: null,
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
export const desktopAppearanceCatalog = appearance

/** Prewarms the 41-theme Rex catalog, active palettes, and all sidebar badges during launch splash. */
export function warmDesktopAppearance(
  scheme: Scheme,
  themeId: string,
  iconMode: DesktopSidebarIconMode = 'theme',
  projects: readonly MarkedProject[] = [],
): void {
  try {
    if (typeof (appearance as { warm?: (schemes?: readonly Scheme[]) => void }).warm === 'function')
      (appearance as { warm: (schemes?: readonly Scheme[]) => void }).warm(['light', 'dark'])
    desktopAppearance(scheme === 'dark', themeId)
    for (const page of Object.keys(SIDEBAR_ICON_PATHS))
      sidebarBadge(page, scheme, themeId, iconMode)
    for (const project of projects.slice(0, 24))
      projectBadge(project, scheme, themeId)
  }
  catch {}
}

const LEGACY_MOBILE_THEME_KEY = 'projectshq.mobile.theme'
const APPEARANCE_MODE_STORAGE_KEY = 'projectshq.desktop.appearanceMode'
const appearanceListeners = new Set<() => void>()

function emitAppearanceChange(): void {
  for (const listener of appearanceListeners) {
    try {
      listener()
    }
    catch {}
  }
}

/** Subscribe to appearance and Rex theme changes within the same native app process. */
export function onAppearanceChange(listener: () => void): () => void {
  appearanceListeners.add(listener)
  return () => appearanceListeners.delete(listener)
}

export function selectTheme(scheme: Scheme, value: string): string {
  const id = appearance.selectTheme(scheme, value)
  emitAppearanceChange()
  return id
}

/**
 * Reads the shared Rex look for mobile screens, preserving any pre-upgrade
 * `projectshq.mobile.theme` choice without resetting it on first launch.
 */
export function selectedMobileLook() {
  const savedMode = readCraftStorage(APPEARANCE_MODE_STORAGE_KEY)
  if (!savedMode) {
    const legacy = readCraftStorage(LEGACY_MOBILE_THEME_KEY)
    if (legacy === 'light' || legacy === 'dark' || legacy === 'system')
      appearance.selectAppearanceMode(legacy)
  }
  return appearance.look()
}

/** Updates system/light/dark mode on mobile, notifies the native host, and syncs open tabs. */
export function selectMobileAppearanceMode(mode: DesktopAppearanceMode): DesktopAppearanceMode {
  const next = appearance.selectAppearanceMode(mode)
  writeCraftStorage(LEGACY_MOBILE_THEME_KEY, next)
  try {
    const bridge = (globalThis as Record<string, any>).craft
    bridge?.window?.setAppearance?.(next)
    bridge?.app?.setAppearance?.(next)
  }
  catch {}
  emitAppearanceChange()
  return next
}

/** Updates the active Rex theme for one scheme on mobile and syncs open tabs. */
export function selectMobileTheme(scheme: Scheme, id: string): string {
  return selectTheme(scheme, id)
}

/** How the window is dressed around its theme. */
export type WindowDress = Pick<DesktopInterfacePrefs, 'style' | 'paneMaterial'> & { tint: boolean }

const PLAIN_DRESS: WindowDress = { style: 'glass', paneMaterial: 'glass', tint: true }
const OPAQUE_DRESS: WindowDress = { style: 'classic', paneMaterial: 'regular', tint: true }

const appearanceCache = new Map<string, ReturnType<typeof buildDesktopAppearance>>()

function buildDesktopAppearance(dark: boolean, id?: string | null, dress: WindowDress = PLAIN_DRESS) {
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

/** ProjectsHQ's board, card and priority surfaces, derived from the chosen theme (memoized). */
export function desktopAppearance(dark: boolean, id?: string | null, dress: WindowDress = PLAIN_DRESS) {
  const scheme: Scheme = dark ? 'dark' : 'light'
  const resolvedId = id ?? appearance.selectedTheme(scheme)
  const key = `${scheme}:${resolvedId}:${dress.style}:${dress.paneMaterial}:${dress.tint ? 1 : 0}`
  const cached = appearanceCache.get(key)
  if (cached)
    return cached
  const built = buildDesktopAppearance(dark, resolvedId, dress)
  if (appearanceCache.size > 48)
    appearanceCache.clear()
  appearanceCache.set(key, built)
  return built
}

const mobileAppearanceCache = new Map<string, ReturnType<typeof buildMobileAppearance>>()

function buildMobileAppearance(dark: boolean, id?: string | null) {
  const rex = desktopAppearance(dark, id, OPAQUE_DRESS)
  return {
    id: rex.id,
    name: rex.name,
    appearance: rex.appearance,
    backgroundHex: rex.backgroundHex,
    foregroundHex: rex.foregroundHex,
    accentHex: rex.accentSolid,
    accentTextHex: rex.accent.color,
    mutedHex: rex.contentSecondary,
    successHex: rex.success.color,
    warningHex: rex.warning.color,
    dangerHex: rex.danger.color,
    canvas: { backgroundColor: rex.terminalBackground },
    header: { backgroundColor: rex.surfaceRaised, borderColor: rex.strokeSubtle },
    card: { backgroundColor: rex.surfaceRaised, borderColor: rex.strokeSubtle },
    surface: { backgroundColor: rex.surfaceSubtle, borderColor: rex.strokeSubtle },
    field: { backgroundColor: rex.surfaceSubtle, borderColor: rex.strokeSubtle, color: rex.content },
    chip: { backgroundColor: rex.surfaceSubtle, borderColor: rex.strokeSubtle },
    chipActive: { backgroundColor: rex.accentSolid, borderColor: rex.accentSolid },
    accentChip: { backgroundColor: rex.accentContainer, borderColor: rex.accentRing },
    primaryBtn: { backgroundColor: rex.accentSolid },
    onPrimary: { color: rex.accentOnSolid },
    text: { color: rex.content },
    secondary: { color: rex.contentSecondary },
    accentText: { color: rex.accent.color },
    line: { borderColor: rex.strokeSubtle },
    dangerTint: { backgroundColor: rex.dangerContainer, borderColor: rex.danger.color },
    warningTint: { backgroundColor: rex.warningContainer, borderColor: rex.warning.color },
    dangerText: { color: rex.danger.color },
    warningText: { color: rex.warning.color },
    successText: { color: rex.success.color },
    priorities: rex.priorities,
  }
}

/** ProjectsHQ's mobile screen surfaces derived from the shared Rex catalog (memoized). */
export function mobileAppearance(dark: boolean, id?: string | null) {
  const scheme: Scheme = dark ? 'dark' : 'light'
  const resolvedId = id ?? appearance.selectedTheme(scheme)
  const key = `${scheme}:${resolvedId}`
  const cached = mobileAppearanceCache.get(key)
  if (cached)
    return cached
  const built = buildMobileAppearance(dark, resolvedId)
  if (mobileAppearanceCache.size > 48)
    mobileAppearanceCache.clear()
  mobileAppearanceCache.set(key, built)
  return built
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

/**
 * The badges draw at 10 points, so this box is 20 pixels wide on a Retina display and one unit is one pixel.
 * Straight lines sit on whole units with a stroke of 2, which keeps their edges sharp.
 */
const ICON_VIEW_BOX = '0 0 20 20'

const SIDEBAR_ICON_PATHS: Readonly<Record<string, string>> = {
  'board': 'M3 3h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z M7 3v14 M13 3v14',
  'github': 'M17 8A7.5 7.5 0 0 0 4 5L2 7 M2 2v5h5 M3 12a7.5 7.5 0 0 0 13 3l2-2 M18 18v-5h-5',
  'inbox': 'M1 11l3-8h12l3 8v4a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2z M1 11h5l2 3h4l2-3h5',
  'list': 'M2 4h.1 M7 4h11 M2 10h.1 M7 10h11 M2 16h.1 M7 16h11',
  'my-issues': 'M10 2a4 4 0 1 0 0 8 4 4 0 1 0 0-8z M2 18c0-3 3-4 8-4s8 1 8 4',
  'overview': 'M2 2h6v6H2z M12 2h6v6h-6z M2 12h6v6H2z M12 12h6v6h-6z',
  'project': 'M1 5a2 2 0 0 1 2-2h4l3 3h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2z',
  'roadmap': 'M4 4h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M2 9h16 M6 1v3 M14 1v3',
  'sprints': 'M4 19V2 M4 3h13l-3 4 3 4H4',
  'team': 'M7 3a3 3 0 1 0 0 6 3 3 0 1 0 0-6z M1 17c0-3 2-4 6-4s6 1 6 4 M14 3a3 3 0 0 1 0 6 M16 13c2 .5 3 2 3 4',
  'triage': 'M10 1v9 M6 6l4 4 4-4 M2 12v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
}

const pageBadges = new Map<string, DesktopSidebarBadge>()

/** A page's badge, in the brand's indigo on the default themes. The same page gives the same object. */
export function sidebarBadge(page: string, scheme: Scheme, themeId: string, mode: DesktopSidebarIconMode): DesktopSidebarBadge {
  const key = `${page}:${scheme}:${themeId}:${mode}`
  let badge = pageBadges.get(key)
  if (!badge) {
    badge = appearance.sidebarBadge(SIDEBAR_ICON_PATHS[page] ?? SIDEBAR_ICON_PATHS.project!, scheme, themeId, { mode, viewBox: ICON_VIEW_BOX, strokeWidth: 2 })
    pageBadges.set(key, badge)
  }
  return badge
}

/** A project's icon on its plate. */
export interface ProjectBadge extends DesktopSidebarBadge {
  markup: string
}

/** One page or project of the sidebar. */
export interface SidebarRowItem {
  id: string
  label: string
  /** On the page being shown. */
  selected?: boolean
  /** The project the pages are about. */
  current?: boolean
  badge: DesktopSidebarBadge | ProjectBadge | null
  hint?: string
  count: string
  compact: boolean
  fill?: boolean
}

const projectBadges = new Map<ProjectMark, Map<string, ProjectBadge>>()

/** A project's badge: its own icon on a plate in the icon's colors. The same project gives the same object. */
export function projectBadge(project: MarkedProject, scheme: Scheme, themeId: string): ProjectBadge {
  const mark = projectMark(project)
  const look = `${scheme}:${themeId}`
  const drawn = projectBadges.get(mark) ?? new Map<string, ProjectBadge>()
  projectBadges.set(mark, drawn)
  const kept = drawn.get(look)
  if (kept)
    return kept
  const base = sidebarBadge('project', scheme, themeId, 'monochrome')
  const { top, middle, bottom, edge } = mark.tones
  const shadows = (base.screen.boxShadow ?? []) as Array<{ color: string }>
  const badge: ProjectBadge = {
    ...base,
    viewBox: mark.viewBox,
    markup: mark.markup,
    screen: {
      ...base.screen,
      gradientFrom: top,
      gradientVia: middle,
      gradientTo: bottom,
      // The rim keeps its strength and takes the plate's color. The white sheen stays white.
      boxShadow: shadows.map(shadow => /^#(?!ffffff)[\da-f]{8}$/i.test(shadow.color) ? { ...shadow, color: edge + shadow.color.slice(7) } : shadow),
    },
  }
  drawn.set(look, badge)
  return badge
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
