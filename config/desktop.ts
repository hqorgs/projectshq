import type { DesktopConfig } from '@stacksjs/types'
import process from 'node:process'

const envVars = typeof Bun !== 'undefined' ? Bun.env : process.env

const updatePublicKey = (envVars.DESKTOP_UPDATE_PUBLIC_KEY || '').trim()
const updateFeedUrl = (envVars.DESKTOP_UPDATE_FEED_URL || '').trim() || 'https://projectshq.org/releases/macos/latest.json'

/**
 * ProjectsHQ native desktop application (Craft + STX).
 *
 * Pure native Craft AppKit host (`resources/native/desktop/Main.stx` and `Settings.stx`)
 * packaged for Mac App Store, TestFlight, and direct 1.0 RC builds (`org.projectshq.app`).
 */
const config: DesktopConfig = {
  macos: {
    appName: 'ProjectsHQ',
    bundleId: 'org.projectshq.app',
    teamId: envVars.APPLE_TEAM_ID || '3JJRNQW6B7',
    version: envVars.MACOS_APP_VERSION || '1.0.0',
    buildNumber: envVars.APPLE_BUILD_NUMBER || envVars.GITHUB_RUN_NUMBER || '94',
    minimumSystemVersion: '13.0',
    category: 'public.app-category.productivity',
    url: envVars.PROJECTSHQ_URL || 'https://projectshq.org',
    nativeScreens: ['Main', 'Settings'],
    nativeScreensDir: 'resources/native/desktop',
    initialScreen: 'Main',
    urlSchemes: ['projectshq'],
    window: {
      width: 1260,
      height: 800,
      minWidth: 940,
      minHeight: 600,
      titlebarStyle: 'transparent',
      trafficLights: [18, 18],
    },
    splash: {
      background: '#101114',
      backgroundDark: '#101114',
      preloadScreens: ['Settings'],
    },
    prewarmWindows: [
      {
        name: 'settings',
        screen: 'Settings',
        route: 'Settings',
        title: 'ProjectsHQ Settings',
        titlebarStyle: 'transparent',
        width: 780,
        height: 560,
        minWidth: 660,
        minHeight: 460,
        keepAlive: true,
        closeBehavior: 'hide',
        when: 'splash',
      },
    ],
    // The flat icon. The Dock's own, which follows light and dark, is in Assets.car: see scripts/app-icon.sh.
    icon: 'resources/desktop/icon.png',
    assets: {
      'sidebar': 'resources/desktop/sidebar',
      'launch-lockup.png': 'resources/desktop/launch-lockup.png',
      'Assets.car': 'resources/desktop/Assets.car',
    },
    sandbox: true,
    entitlements: {
      'com.apple.security.files.user-selected.read-write': true,
      // Without this the hardened runtime keeps JavaScriptCore's compiler off, and every screen runs interpreted.
      'com.apple.security.cs.allow-jit': true,
    },
    infoPlist: {
      CFBundleIconName: 'AppIcon',
      NSHumanReadableCopyright: '© 2026 ProjectsHQ',
    },
    dockMenu: [
      { title: 'New Issue', action: 'new-card' },
      { title: 'Open Inbox', action: 'nav-inbox' },
      { title: 'Open Triage Queue', action: 'nav-triage' },
      { title: 'Sync All GitHub Repos', action: 'sync-github' },
      { title: 'Settings…', action: 'settings' },
    ],
    statusItems: [
      {
        id: 'projectshq-menubar',
        icon: 'square.stack.3d.up.fill',
        template: true,
        tooltip: 'ProjectsHQ',
        accessibilityLabel: 'ProjectsHQ Menu Bar',
        menu: [
          { id: 'new-card', label: 'New Issue', shortcut: 'cmd+n', icon: 'plus.circle.fill' },
          { id: 'command-menu', label: 'Command Menu…', shortcut: 'cmd+k', icon: 'command' },
          { separator: true },
          { id: 'nav-inbox', label: 'Inbox', icon: 'tray.fill' },
          { id: 'nav-triage', label: 'Triage Queue', icon: 'tray.and.arrow.down.fill' },
          { id: 'nav-my-issues', label: 'My Issues', icon: 'person.crop.circle' },
          { separator: true },
          { id: 'sync-github', label: 'Sync GitHub Repos', icon: 'arrow.triangle.2.circlepath' },
          { id: 'settings', label: 'Settings…', shortcut: 'cmd+,', icon: 'gearshape' },
        ],
      },
    ],
    globalShortcuts: [
      { id: 'new-card', accelerator: 'cmd+shift+space' },
    ],
    ...(updatePublicKey
      ? {
          updates: {
            feedUrl: updateFeedUrl,
            publicKeys: { primary: updatePublicKey },
            channel: envVars.DESKTOP_UPDATE_CHANNEL || 'rc',
            checkEveryHours: 12,
          },
        }
      : {}),
    privacy: {
      tracking: false,
      collectedDataTypes: [],
      accessedApiTypes: [
        {
          type: 'NSPrivacyAccessedAPICategoryUserDefaults',
          reasons: ['CA92.1'],
        },
      ],
    },
  },
}

export default config
