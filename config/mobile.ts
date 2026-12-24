import type { MobileConfig } from '@stacksjs/types'
import process from 'node:process'

const envVars = typeof Bun !== 'undefined' ? Bun.env : process.env
const mobileUrl = (envVars.MOBILE_URL || '').trim() || 'https://projectshq.org'

const nativeScreens = {
  '/': 'Boards',
  '/sprints': 'Sprints',
  '/inbox': 'Inbox',
  '/github': 'GitHub',
  '/settings': 'Settings',
} as const

const tabs = [
  { id: '/', title: 'Projects', symbol: 'rectangle.3.group.fill' },
  { id: '/sprints', title: 'Cycles', symbol: 'flag.checkered' },
  { id: '/inbox', title: 'Inbox', symbol: 'tray.fill' },
  { id: '/github', title: 'GitHub', symbol: 'arrow.triangle.2.circlepath.circle.fill' },
  { id: '/settings', title: 'Settings', symbol: 'gearshape.fill' },
]

export default {
  ios: {
    appName: 'ProjectsHQ',
    bundleId: envVars.IOS_BUNDLE_ID || 'org.projectshq.app',
    version: envVars.IOS_APP_VERSION || '1.0.0',
    buildNumber: envVars.IOS_BUILD_NUMBER || envVars.APPLE_BUILD_NUMBER || envVars.GITHUB_RUN_NUMBER || '90',
    deploymentTarget: '16.0',
    teamId: envVars.APPLE_TEAM_ID || '3JJRNQW6B7',
    testFlightGroups: ['Team'],
    testFlightDelivery: 'upload',
    renderer: 'native',
    nativeScreensDir: 'resources/native/mobile',
    nativeScreens,
    tabs,
    url: mobileUrl,
    appearance: 'system',
    darkMode: true,
    backgroundColor: '#f6f7f9',
    backgroundColorDark: '#0b0c0e',
    tintColor: '#4a52d6',
    appIcon: 'resources/desktop/icon.png',
    splash: {
      accent: '#4a52d6',
      size: 96,
      shape: 'rounded',
    },
    orientations: ['portrait', 'portrait-upside-down', 'landscape-left', 'landscape-right'],
    urlSchemes: ['projectshq'],
    associatedDomains: ['applinks:projectshq.org'],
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
    capabilities: {
      haptics: true,
      share: true,
      secureStorage: true,
      clipboard: true,
      deepLinks: true,
    },
  },
  android: {
    appName: 'ProjectsHQ',
    packageName: envVars.ANDROID_PACKAGE_NAME || 'org.projectshq.app',
    version: envVars.ANDROID_APP_VERSION || '1.0.0',
    versionCode: Number(envVars.ANDROID_VERSION_CODE || envVars.APPLE_BUILD_NUMBER || '90') || 90,
    minSdk: 26,
    targetSdk: 35,
    renderer: 'native',
    nativeScreensDir: 'resources/native/mobile',
    nativeScreens,
    tabs,
    url: mobileUrl,
    appearance: 'system',
    darkMode: true,
    backgroundColor: '#f6f7f9',
    backgroundColorDark: '#0b0c0e',
    notificationColor: '#4a52d6',
    appIcon: 'resources/desktop/icon.png',
    splash: {
      accent: '#4a52d6',
      size: 96,
      shape: 'rounded',
    },
    urlSchemes: ['projectshq'],
    capabilities: {
      haptics: true,
      share: true,
      secureStorage: true,
      clipboard: true,
      deepLinks: true,
    },
  },
} satisfies MobileConfig
