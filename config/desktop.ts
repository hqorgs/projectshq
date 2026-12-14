import type { DesktopConfig } from '@stacksjs/types'
import process from 'node:process'

const envVars = typeof Bun !== 'undefined' ? Bun.env : process.env

/**
 * ProjectsHQ native desktop application (Craft + STX).
 *
 * Pure native Craft AppKit host (`resources/native/desktop/Main.stx` and `Settings.stx`)
 * packaged for Mac App Store & TestFlight (`org.projectshq.app`).
 */
const config: DesktopConfig = {
  macos: {
    appName: 'ProjectsHQ',
    bundleId: 'org.projectshq.app',
    teamId: envVars.APPLE_TEAM_ID || '3JJRNQW6B7',
    version: envVars.MACOS_APP_VERSION || '1.0.0',
    buildNumber: envVars.APPLE_BUILD_NUMBER || '1',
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
      trafficLights: [16, 16],
    },
    icon: 'resources/desktop/icon.png',
    sandbox: true,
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
