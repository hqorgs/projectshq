const REFRESH_KEY = 'projectshq.native.refreshIntervalSec.v1'
const AUTO_PUSH_KEY = 'projectshq.native.defaultPostToGitHub.v1'
const DEFAULT_PRIORITY_KEY = 'projectshq.native.defaultPriority.v1'

function craftHandle(): any {
  return (globalThis as Record<string, any>).craft ?? null
}

function nativeBridge(): Record<string, any> | null {
  return (globalThis as Record<string, any>).__stxNativeBridge ?? null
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
    if (typeof craft?.storage?.get === 'function') {
      const val = craft.storage.get(key)
      if (typeof val === 'string' && val.length > 0)
        return val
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
    if (typeof craft?.storage?.setSync === 'function')
      craft.storage.setSync(key, value)
    else if (typeof craft?.storage?.set === 'function')
      craft.storage.set(key, value)
    if (typeof localStorage !== 'undefined')
      localStorage.setItem(key, value)
  }
  catch {}
}

export function getAppVersionLabel(): string {
  const bridge = nativeBridge()
  const ver = String(bridge?.appVersion ?? '').trim()
  const build = String(bridge?.appBuild ?? '').trim()
  if (ver && build)
    return `${ver} (${build})`
  return ver || '1.0.0 (1)'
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

export async function getLaunchAtLogin(): Promise<boolean> {
  try {
    const desktop = craftHandle()?.desktop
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
  title: string
  items: NativeMenuItem[]
}

export function setNativeAppMenus(menus: NativeMenuDefinition[]): void {
  try {
    const fn = craftHandle()?.desktop?.setMenus
    if (typeof fn === 'function')
      void fn(menus)
  }
  catch {}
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
    if (typeof craft?.shell?.openExternal === 'function') {
      void craft.shell.openExternal(clean)
      return
    }
    if (typeof craft?.openURL === 'function') {
      void craft.openURL(clean)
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

export function triggerHaptic(kind: 'selection' | 'success' | 'warning' | 'error' = 'selection'): void {
  try {
    const haptics = craftHandle()?.haptics
    if (!haptics)
      return
    if (kind === 'selection' && typeof haptics.selection === 'function') {
      void haptics.selection()
      return
    }
    if (typeof haptics.notification === 'function') {
      void haptics.notification(kind === 'selection' ? 'success' : kind)
      return
    }
    if (typeof haptics.impact === 'function')
      void haptics.impact('light')
  }
  catch {}
}
