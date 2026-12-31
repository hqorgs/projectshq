import type { DesktopConfig } from '@stacksjs/types'
import process from 'node:process'

const envVars = typeof Bun !== 'undefined' ? Bun.env : process.env

const updatePublicKey = (envVars.DESKTOP_UPDATE_PUBLIC_KEY || '').trim()
const updateFeedUrl = (envVars.DESKTOP_UPDATE_FEED_URL || '').trim() || 'https://projectshq.org/releases/macos/latest.json'

/**
 * ProjectsHQ native macOS application (Craft + STX).
 *
 * Bundle ID (`org.projectshq.app`), version (`package.json` / `MACOS_APP_VERSION`),
 * minimum macOS (`13.0`), category, native screen discovery (`Main`, `Settings`),
 * URL scheme (`projectshq`), icon, sandbox, JIT entitlement, and Apple privacy
 * manifest are inferred by Stacks 0.76.50+.
 */
const config: DesktopConfig = {
  macos: {
    appName: 'ProjectsHQ',
    teamId: envVars.APPLE_TEAM_ID || '3JJRNQW6B7',
    buildNumber: envVars.APPLE_BUILD_NUMBER || envVars.GITHUB_RUN_NUMBER || '94',
    url: envVars.PROJECTSHQ_URL || 'https://projectshq.org',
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
        screen: 'Settings',
        title: 'ProjectsHQ Settings',
        titlebarStyle: 'transparent',
        width: 780,
        height: 560,
        minWidth: 660,
        minHeight: 460,
      },
    ],
    // The Dock icon that follows light and dark lives in Assets.car (scripts/app-icon.sh).
    assets: {
      sidebar: 'resources/desktop/sidebar',
      'launch-lockup.png': 'resources/desktop/launch-lockup.png',
      'Assets.car': 'resources/desktop/Assets.car',
    },
    entitlements: {
      'com.apple.security.files.user-selected.read-write': true,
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
  },
}

export default config
