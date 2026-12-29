const REFRESH_KEY = 'projectshq.native.refreshIntervalSec.v1'
const AUTO_PUSH_KEY = 'projectshq.native.defaultPostToGitHub.v1'
const DEFAULT_PRIORITY_KEY = 'projectshq.native.defaultPriority.v1'
const DOCK_BADGE_KEY = 'projectshq.native.dockBadgeEnabled.v1'
const DOCK_BADGE_SOURCE_KEY = 'projectshq.native.dockBadgeSource.v1'
const SSE_ENABLED_KEY = 'projectshq.native.sseEnabled.v1'
const NOTIFICATIONS_ENABLED_KEY = 'projectshq.native.notificationsEnabled.v1'
const DEFAULT_SECTION_KEY = 'projectshq.native.defaultSection.v1'

function craftHandle(): any {
  return (globalThis as Record<string, any>).craft ?? null
}

function nativeBridge(): Record<string, any> | null {
  return (globalThis as Record<string, any>).__stxNativeBridge ?? null
}

function hasCraftStorage(): boolean {
  const storage = craftHandle()?.storage
  return typeof storage?.getSync === 'function' || typeof storage?.setSync === 'function' || typeof storage?.set === 'function'
}

export function readCraftStorage(key: string): string | null {
  try {
    const craft = craftHandle()
    if (typeof craft?.storage?.getSync === 'function') {
      const val = craft.storage.getSync(key)
      if (typeof val === 'string' && val.length > 0)
        return val
      if (val && typeof val === 'object')
        return JSON.stringify(val)
    }
    if (typeof localStorage !== 'undefined')
      return localStorage.getItem(key)
  }
  catch {}
  return null
}

export function writeCraftStorage(key: string, value: string): void {
  try {
    const craft = craftHandle()
    if (typeof craft?.storage?.setSync === 'function') {
      craft.storage.setSync(key, value)
      return
    }
    if (typeof craft?.storage?.set === 'function') {
      void craft.storage.set(key, value)
      return
    }
    if (typeof localStorage !== 'undefined')
      localStorage.setItem(key, value)
  }
  catch {}
}

/** Prefer non-blocking async storage write for large cache snapshots so the macOS UI thread never stalls on NSUserDefaults plist serialization. */
export function writeCraftStorageAsync(key: string, value: string): void {
  try {
    const craft = craftHandle()
    if (typeof craft?.storage?.set === 'function') {
      void craft.storage.set(key, value)
      return
    }
    writeCraftStorage(key, value)
  }
  catch {}
}

export function removeCraftStorage(key: string): void {
  try {
    const craft = craftHandle()
    if (typeof craft?.storage?.remove === 'function')
      void craft.storage.remove(key)
    if (typeof localStorage !== 'undefined')
      localStorage.removeItem(key)
  }
  catch {}
}

/**
 * Removes legacy duplicate `localStorage` copies of `projectshq.native.*` keys
 * when Craft's native `craft.storage` is active (both back onto NSUserDefaults,
 * so mirroring into `localStorage` previously doubled the preferences plist size).
 */
export function purgeLegacyLocalStorageDuplicates(prefix = 'projectshq.native.'): void {
  try {
    if (!hasCraftStorage() || typeof localStorage === 'undefined')
      return
    const toRemove: string[] = []
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (key && key.startsWith(prefix))
        toRemove.push(key)
    }
    for (const key of toRemove)
      localStorage.removeItem(key)
  }
  catch {}
}

export function listCraftStorageKeys(): Promise<string[]> {
  try {
    const craft = craftHandle()
    if (typeof craft?.storage?.keys === 'function')
      return Promise.resolve(craft.storage.keys()).then(keys => Array.isArray(keys) ? keys.map(String) : []).catch(() => [])
    if (typeof localStorage !== 'undefined') {
      const keys: string[] = []
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i)
        if (k)
          keys.push(k)
      }
      return Promise.resolve(keys)
    }
  }
  catch {}
  return Promise.resolve([])
}

export function readSecureSecret(key: string): string | null {
  try {
    const craft = craftHandle()
    if (craft?.capabilities?.secureStorage && typeof craft?.secureStorage?.getSync === 'function') {
      const val = craft.secureStorage.getSync(key)
      if (typeof val === 'string' && val.length > 0)
        return val
    }
  }
  catch {}
  return null
}

export async function writeSecureSecret(key: string, value: string): Promise<boolean> {
  try {
    const craft = craftHandle()
    if (craft?.capabilities?.secureStorage && typeof craft?.secureStorage?.set === 'function') {
      const saved = await craft.secureStorage.set(key, value)
      return saved !== false && readSecureSecret(key) === value
    }
  }
  catch {}
  return false
}

export async function removeSecureSecret(key: string): Promise<void> {
  try {
    const craft = craftHandle()
    if (craft?.capabilities?.secureStorage) {
      if (typeof craft?.secureStorage?.remove === 'function')
        await craft.secureStorage.remove(key)
      else if (typeof craft?.secureStorage?.delete === 'function')
        await craft.secureStorage.delete(key)
    }
  }
  catch {}
}

export function getAppVersionLabel(): string {
  const bridge = nativeBridge()
  const ver = String(bridge?.appVersion ?? craftHandle()?.app?.version ?? '').trim()
  const build = String(bridge?.appBuild ?? craftHandle()?.app?.build ?? '').trim()
  if (ver && build)
    return `${ver} (${build})`
  return ver || '1.0.0 (93)'
}

export function getInitialWindowParam(key: string): string {
  try {
    const params = (globalThis as Record<string, any>).__stxNativeParams
    if (params && typeof params === 'object' && params[key] != null)
      return String(params[key])
  }
  catch {}
  return ''
}

export function getRefreshIntervalSec(): number {
  const raw = readCraftStorage(REFRESH_KEY)
  if (raw == null)
    return 60
  const parsed = Number(raw)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 60
}

export function setRefreshIntervalSec(sec: number): void {
  const next = Math.max(0, Math.round(sec))
  writeCraftStorage(REFRESH_KEY, String(next))
  notifyOtherWindows({ type: 'projectshq:sync', reason: 'refresh-interval', refreshIntervalSec: next })
}

export function getDefaultPostToGitHub(): boolean {
  return readCraftStorage(AUTO_PUSH_KEY) === '1'
}

export function setDefaultPostToGitHub(enabled: boolean): void {
  writeCraftStorage(AUTO_PUSH_KEY, enabled ? '1' : '0')
  notifyOtherWindows({ type: 'projectshq:sync', reason: 'github-default', enabled })
}

export function getDefaultCardPriority(): 'urgent' | 'high' | 'medium' | 'low' {
  const raw = readCraftStorage(DEFAULT_PRIORITY_KEY)
  if (raw === 'urgent' || raw === 'high' || raw === 'medium' || raw === 'low')
    return raw
  return 'medium'
}

export function setDefaultCardPriority(priority: 'urgent' | 'high' | 'medium' | 'low'): void {
  writeCraftStorage(DEFAULT_PRIORITY_KEY, priority)
  notifyOtherWindows({ type: 'projectshq:sync', reason: 'priority-default', priority })
}

export function getDockBadgeEnabled(): boolean {
  return readCraftStorage(DOCK_BADGE_KEY) !== '0'
}

export function setDockBadgeEnabled(enabled: boolean): void {
  writeCraftStorage(DOCK_BADGE_KEY, enabled ? '1' : '0')
  if (!enabled)
    setNativeDockBadge(0)
  notifyOtherWindows({ type: 'projectshq:sync', reason: 'dock-badge', enabled })
}

export type DockBadgeSource = 'urgent' | 'inbox' | 'my-issues' | 'triage'

export function getDockBadgeSource(): DockBadgeSource {
  const raw = readCraftStorage(DOCK_BADGE_SOURCE_KEY)
  return raw === 'inbox' || raw === 'my-issues' || raw === 'triage' ? raw : 'urgent'
}

export function setDockBadgeSource(source: DockBadgeSource): void {
  writeCraftStorage(DOCK_BADGE_SOURCE_KEY, source)
  notifyOtherWindows({ type: 'projectshq:sync', reason: 'dock-badge', source })
}

export function getSseEnabled(): boolean {
  return readCraftStorage(SSE_ENABLED_KEY) !== '0'
}

export function setSseEnabled(enabled: boolean): void {
  writeCraftStorage(SSE_ENABLED_KEY, enabled ? '1' : '0')
  notifyOtherWindows({ type: 'projectshq:sync', reason: 'sse-enabled', enabled })
}

export function getDesktopNotificationsEnabled(): boolean {
  return readCraftStorage(NOTIFICATIONS_ENABLED_KEY) !== '0'
}

export function setDesktopNotificationsEnabled(enabled: boolean): void {
  writeCraftStorage(NOTIFICATIONS_ENABLED_KEY, enabled ? '1' : '0')
  notifyOtherWindows({ type: 'projectshq:sync', reason: 'notifications', enabled })
}

export type DefaultLandingSection = 'overview' | 'board' | 'inbox' | 'my-issues' | 'triage'

export function getDefaultLandingSection(): DefaultLandingSection {
  const raw = readCraftStorage(DEFAULT_SECTION_KEY)
  return raw === 'board' || raw === 'inbox' || raw === 'my-issues' || raw === 'triage' ? raw : 'overview'
}

export function setDefaultLandingSection(section: DefaultLandingSection): void {
  writeCraftStorage(DEFAULT_SECTION_KEY, section)
  notifyOtherWindows({ type: 'projectshq:sync', reason: 'default-section', section })
}

export function showNativeNotification(options: { title: string, body: string, subtitle?: string }): void {
  try {
    const fn = craftHandle()?.notifications?.show ?? craftHandle()?.desktop?.notify
    if (typeof fn === 'function')
      void fn(options)
  }
  catch {}
}

export async function exportNativeFile(options: { suggestedName: string, content: string, mimeType?: string }): Promise<boolean> {
  try {
    const desktop = craftHandle()?.desktop
    if (typeof desktop?.exportFile === 'function') {
      const res = await desktop.exportFile(options)
      return res !== false
    }
    if (typeof desktop?.saveFile === 'function') {
      const res = await desktop.saveFile(options)
      return res !== false
    }
  }
  catch {}
  return false
}

export function onDesktopBeforeQuit(handler: () => boolean | Promise<boolean>): () => void {
  try {
    const register = craftHandle()?.desktop?.onQuit ?? craftHandle()?.desktop?.onBeforeQuit
    if (typeof register === 'function') {
      const stop = register(handler)
      if (typeof stop === 'function')
        return stop
    }
  }
  catch {}
  return () => {}
}

export type DesktopUpdateState = 'unavailable' | 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'installing' | 'installed' | 'error' | 'refused'

export interface DesktopUpdateStatus {
  currentVersion: string
  state: DesktopUpdateState
  selfUpdating: boolean
  reason?: string
  version?: string
  notes?: string
  publishedAt?: string
  progress?: number
  error?: string
  message?: string
  lastCheckedAt?: string
}

function normalizeUpdateStatus(raw: unknown): DesktopUpdateStatus | null {
  if (!raw || typeof raw !== 'object')
    return null
  const obj = raw as Record<string, unknown>
  if (typeof obj.state !== 'string')
    return null
  return {
    currentVersion: typeof obj.currentVersion === 'string' && obj.currentVersion ? obj.currentVersion : getAppVersionLabel(),
    state: obj.state as DesktopUpdateState,
    selfUpdating: Boolean(obj.selfUpdating),
    reason: typeof obj.reason === 'string' ? obj.reason : undefined,
    version: typeof obj.version === 'string' ? obj.version : undefined,
    notes: typeof obj.notes === 'string' ? obj.notes : undefined,
    publishedAt: typeof obj.publishedAt === 'string' ? obj.publishedAt : undefined,
    progress: typeof obj.progress === 'number' ? obj.progress : undefined,
    error: typeof obj.error === 'string' ? obj.error : undefined,
    message: typeof obj.message === 'string' ? obj.message : undefined,
    lastCheckedAt: typeof obj.lastCheckedAt === 'string' ? obj.lastCheckedAt : undefined,
  }
}

export async function getDesktopUpdateStatus(): Promise<DesktopUpdateStatus | null> {
  try {
    const updater = craftHandle()?.updater
    if (typeof updater?.getStatus === 'function')
      return normalizeUpdateStatus(await updater.getStatus())
    if (typeof updater?.status === 'function')
      return normalizeUpdateStatus(await updater.status())
  }
  catch {}
  return null
}

export function onDesktopUpdateChange(handler: (status: DesktopUpdateStatus) => void): () => void {
  try {
    const updater = craftHandle()?.updater
    const register = updater?.onChange ?? updater?.onStatusChange
    if (typeof register === 'function') {
      const stop = register((raw: unknown) => {
        const parsed = normalizeUpdateStatus(raw)
        if (parsed)
          handler(parsed)
      })
      if (typeof stop === 'function')
        return stop
    }
  }
  catch {}
  return () => {}
}

export async function checkDesktopUpdate(): Promise<DesktopUpdateStatus | null> {
  try {
    const updater = craftHandle()?.updater
    if (typeof updater?.check === 'function')
      return normalizeUpdateStatus(await updater.check())
  }
  catch {}
  return null
}

export async function installDesktopUpdate(): Promise<DesktopUpdateStatus | null> {
  try {
    const updater = craftHandle()?.updater
    if (typeof updater?.install === 'function')
      return normalizeUpdateStatus(await updater.install())
  }
  catch {}
  return null
}

export async function relaunchDesktopForUpdate(): Promise<boolean> {
  try {
    const updater = craftHandle()?.updater
    if (typeof updater?.relaunch === 'function') {
      await updater.relaunch()
      return true
    }
  }
  catch {}
  return false
}

export async function checkForNativeUpdates(): Promise<{ supported: boolean, available?: boolean, version?: string, message: string }> {
  try {
    const updater = craftHandle()?.updater
    if (typeof updater?.check === 'function') {
      const res = await updater.check()
      if (res?.available)
        return { supported: true, available: true, version: String(res.version || ''), message: `Update ${res.version || ''} is available.` }
      return { supported: true, available: false, message: 'You are running the latest version.' }
    }
  }
  catch (err) {
    return { supported: true, message: err instanceof Error ? err.message : 'Update check failed.' }
  }
  return { supported: false, message: 'Automatic updates are not available in this build.' }
}

export function notifyOtherWindows(payload: Record<string, unknown>): void {
  try {
    const post = craftHandle()?.desktop?.post
    if (typeof post === 'function')
      void post(payload)
  }
  catch {}
}

export function openNativeSettingsWindow(appName: string, pane?: string): boolean {
  try {
    const desktop = craftHandle()?.desktop
    if (typeof desktop?.openWindow === 'function') {
      void desktop.openWindow({
        name: 'settings',
        route: 'Settings',
        title: `${appName} Settings`,
        titlebarStyle: 'transparent',
        width: 780,
        height: 560,
        minWidth: 660,
        minHeight: 460,
        ...(pane ? { params: { pane } } : {}),
      })
      if (pane)
        notifyOtherWindows({ type: 'projectshq:settings-pane', pane })
      return true
    }
  }
  catch {}
  return false
}

export function onDesktopCommand(handler: (id: string) => void): () => void {
  try {
    const register = craftHandle()?.desktop?.onCommand
    if (typeof register === 'function') {
      const stop = register(handler)
      if (typeof stop === 'function')
        return stop
    }
  }
  catch {}
  return () => {}
}

export function onDesktopModifiers(handler: (modifiers: { command: boolean, shift: boolean, option: boolean, control: boolean }) => void): () => void {
  try {
    const register = craftHandle()?.desktop?.onModifiers
    if (typeof register === 'function') {
      const stop = register((mods: Record<string, unknown>) => {
        handler({
          command: Boolean(mods?.command),
          shift: Boolean(mods?.shift),
          option: Boolean(mods?.option),
          control: Boolean(mods?.control),
        })
      })
      if (typeof stop === 'function')
        return stop
    }
  }
  catch {}
  return () => {}
}

export function onDesktopMessage(handler: (message: Record<string, any>, from: string) => void): () => void {
  try {
    const register = craftHandle()?.desktop?.onMessage
    if (typeof register === 'function') {
      const stop = register((msg: unknown, from: string) => {
        if (msg && typeof msg === 'object')
          handler(msg as Record<string, any>, from || '')
      })
      if (typeof stop === 'function')
        return stop
    }
  }
  catch {}
  return () => {}
}

const PENDING_MOBILE_TARGET_KEY = 'projectshq.mobile.pendingTarget.v1'

export interface PendingMobileTarget {
  boardId?: number | null
  cardId?: number | null
  cardKey?: string | null
}

export function setPendingMobileTarget(target: PendingMobileTarget): void {
  try {
    writeCraftStorage(PENDING_MOBILE_TARGET_KEY, JSON.stringify({ ...target, at: Date.now() }))
  }
  catch {}
}

export function takePendingMobileTarget(): PendingMobileTarget | null {
  try {
    const raw = readCraftStorage(PENDING_MOBILE_TARGET_KEY)
    if (!raw)
      return null
    removeCraftStorage(PENDING_MOBILE_TARGET_KEY)
    const parsed = JSON.parse(raw) as PendingMobileTarget & { at?: number }
    if (parsed.at && Date.now() - parsed.at > 60_000)
      return null
    return {
      boardId: parsed.boardId ?? null,
      cardId: parsed.cardId ?? null,
      cardKey: parsed.cardKey ?? null,
    }
  }
  catch {
    return null
  }
}

export function navigateMobileTab(path: string): boolean {
  try {
    const nav = craftHandle()?.navigation
    if (typeof nav?.open === 'function') {
      void nav.open(path)
      return true
    }
    if (typeof nav?.navigate === 'function') {
      void nav.navigate(path)
      return true
    }
  }
  catch {}
  return false
}

export function onNativeOpenUrl(handler: (urls: string[]) => void): () => void {
  const cleanups: Array<() => void> = []
  try {
    const craft = craftHandle()
    const desktop = craft?.desktop
    if (typeof desktop?.takeOpenedURLs === 'function') {
      void Promise.resolve(desktop.takeOpenedURLs())
        .then((urls: unknown) => {
          if (Array.isArray(urls) && urls.length > 0)
            handler(urls.filter((u): u is string => typeof u === 'string'))
        })
        .catch(() => {})
    }
    if (typeof desktop?.onOpenURL === 'function') {
      const stop = desktop.onOpenURL(handler)
      if (typeof stop === 'function')
        cleanups.push(stop)
    }
    const deepLinks = craft?.deepLinks
    if (typeof deepLinks?.getInitialURL === 'function') {
      void Promise.resolve(deepLinks.getInitialURL())
        .then((url: unknown) => {
          if (typeof url === 'string' && url.trim())
            handler([url])
        })
        .catch(() => {})
    }
    if (typeof deepLinks?.onLink === 'function') {
      const stop = deepLinks.onLink((url: unknown) => {
        if (typeof url === 'string' && url.trim())
          handler([url])
        else if (url && typeof url === 'object' && typeof (url as any).url === 'string')
          handler([String((url as any).url)])
      })
      if (typeof stop === 'function')
        cleanups.push(stop)
    }
  }
  catch {}
  return () => {
    for (const stop of cleanups) {
      try {
        stop()
      }
      catch {}
    }
  }
}

export function onAppLifecycleChange(handler: (state: string) => void): () => void {
  try {
    const lifecycle = craftHandle()?.lifecycle
    const register = lifecycle?.onStateChange ?? lifecycle?.onChange
    if (typeof register === 'function') {
      const stop = register(handler)
      if (typeof stop === 'function')
        return stop
    }
  }
  catch {}
  return () => {}
}

export type DesktopAppearance = 'system' | 'light' | 'dark'

export async function appAppearance(value?: DesktopAppearance): Promise<DesktopAppearance | null> {
  const preference = craftHandle()?.desktop?.appearance
  if (!preference)
    return null
  try {
    const result = value ? await preference.set(value) : await preference.get()
    return result === 'light' || result === 'dark' || result === 'system' ? result : null
  }
  catch {
    return null
  }
}

export async function getLaunchAtLogin(): Promise<boolean> {
  try {
    const desktop = craftHandle()?.desktop
    if (typeof desktop?.launchAtLogin?.get === 'function') {
      const res = await desktop.launchAtLogin.get()
      return Boolean(res === true || res?.enabled === true)
    }
    if (typeof desktop?.getLaunchAtLogin === 'function') {
      const res = await desktop.getLaunchAtLogin()
      return Boolean(res === true || res?.enabled === true)
    }
  }
  catch {}
  return false
}

export async function setLaunchAtLogin(enabled: boolean): Promise<boolean> {
  try {
    const desktop = craftHandle()?.desktop
    if (typeof desktop?.launchAtLogin?.set === 'function') {
      const res = await desktop.launchAtLogin.set(enabled)
      return Boolean(res === true || res?.enabled === true)
    }
    if (typeof desktop?.setLaunchAtLogin === 'function') {
      const res = await desktop.setLaunchAtLogin(enabled)
      return Boolean(res === true || res?.enabled === true)
    }
  }
  catch {}
  return false
}

export interface NativeMenuItem {
  id?: string
  label?: string
  shortcut?: string
  icon?: string
  separator?: boolean
  disabled?: boolean
  checked?: boolean
}

export interface NativeMenuDefinition {
  label: string
  title?: string
  items: NativeMenuItem[]
}

export function setNativeAppMenus(menus: NativeMenuDefinition[]): void {
  try {
    const fn = craftHandle()?.desktop?.setMenus
    if (typeof fn === 'function') {
      const normalized = menus.map(m => ({
        label: m.label || m.title || 'Menu',
        items: m.items,
      }))
      void fn(normalized)
    }
  }
  catch {}
}

export function focusNativeControl(identifier: string): void {
  try {
    const fn = craftHandle()?.desktop?.focus
    if (typeof fn === 'function' && identifier)
      void fn(identifier)
  }
  catch {}
}

let lastDockBadgeCraft: unknown = null
let lastDockBadgeCount: number | null = null

export function setNativeDockBadge(count: number): void {
  try {
    const clean = Number.isFinite(count) ? Math.max(0, Math.round(count)) : 0
    const craft = craftHandle()
    if (craft === lastDockBadgeCraft && clean === lastDockBadgeCount)
      return
    lastDockBadgeCraft = craft
    lastDockBadgeCount = clean
    if (typeof craft?.desktop?.setBadge === 'function') {
      void craft.desktop.setBadge(clean)
      return
    }
    if (clean > 0 && typeof craft?.badge?.set === 'function')
      void craft.badge.set(clean)
    else if (clean === 0 && typeof craft?.badge?.clear === 'function')
      void craft.badge.clear()
  }
  catch {}
}

export function announceForAccessibility(message: string): void {
  const clean = String(message || '').trim()
  if (!clean)
    return
  try {
    const fn = craftHandle()?.accessibility?.announce
    if (typeof fn === 'function')
      void fn(clean)
  }
  catch {}
}

export async function confirmNativeAction(options: {
  title: string
  message: string
  confirmLabel?: string
  cancelLabel?: string
  destructive?: boolean
}): Promise<boolean> {
  try {
    const fn = craftHandle()?.dialog?.confirm
    if (typeof fn === 'function')
      return (await fn(options)) === true
  }
  catch {}
  return false
}

export async function openNativeContextMenu(items: Array<{
  id?: string
  title?: string
  icon?: string
  checked?: boolean
  separator?: boolean
  disabled?: boolean
}>): Promise<string | null> {
  try {
    const fn = craftHandle()?.desktop?.contextMenu
    if (typeof fn === 'function')
      return await fn(items)
  }
  catch {}
  return null
}

export async function copyToClipboard(text: string): Promise<boolean> {
  const value = String(text ?? '')
  if (!value)
    return false
  try {
    const clip = craftHandle()?.clipboard
    if (typeof clip?.write === 'function') {
      await clip.write(value)
      return true
    }
    if (typeof clip?.setString === 'function') {
      await clip.setString(value)
      return true
    }
    if (typeof clip?.writeText === 'function') {
      await clip.writeText(value)
      return true
    }
    if (typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function') {
      await navigator.clipboard.writeText(value)
      return true
    }
  }
  catch {}
  return false
}

export function openExternalUrl(url: string): void {
  const clean = String(url || '').trim()
  if (!clean)
    return
  try {
    const craft = craftHandle()
    if (typeof craft?.linking?.openURL === 'function') {
      void craft.linking.openURL(clean)
      return
    }
    if (typeof craft?.openURL === 'function') {
      void craft.openURL(clean)
      return
    }
    if (typeof craft?.shell?.openExternal === 'function') {
      void craft.shell.openExternal(clean)
      return
    }
    if (typeof craft?.system?.openUrl === 'function') {
      void craft.system.openUrl(clean)
      return
    }
    if (typeof globalThis.open === 'function')
      globalThis.open(clean, '_blank')
  }
  catch {}
}

export async function shareNativeContent(options: { title?: string, text?: string, url?: string }): Promise<boolean> {
  try {
    const share = craftHandle()?.share
    if (typeof share?.share === 'function') {
      await share.share(options)
      return true
    }
    if (typeof share === 'function') {
      await share(options)
      return true
    }
  }
  catch {}
  const fallback = options.url || options.text || options.title || ''
  return fallback ? copyToClipboard(fallback) : false
}

export function triggerHaptic(kind: 'selection' | 'impact' | 'success' | 'warning' | 'error' = 'selection'): void {
  try {
    const haptics = craftHandle()?.haptics
    if (!haptics)
      return
    if (kind === 'selection' && typeof haptics.selection === 'function') {
      void haptics.selection()
      return
    }
    if (kind === 'impact' && typeof haptics.impact === 'function') {
      void haptics.impact('medium')
      return
    }
    if (typeof haptics.notification === 'function') {
      void haptics.notification(kind === 'selection' || kind === 'impact' ? 'success' : kind)
      return
    }
    if (typeof haptics.impact === 'function')
      void haptics.impact('light')
  }
  catch {}
}

export function desktopScheme(): 'light' | 'dark' {
  try {
    return craftHandle()?.appearance?.colorScheme?.() === 'dark' ? 'dark' : 'light'
  }
  catch {
    return 'light'
  }
}

export function onDesktopScheme(handler: (scheme: 'light' | 'dark') => void): () => void {
  try {
    const register = craftHandle()?.appearance?.onChange
    if (typeof register === 'function') {
      const stop = register((next: string) => handler(next === 'dark' ? 'dark' : 'light'))
      if (typeof stop === 'function')
        return stop
    }
  }
  catch {}
  return () => {}
}
