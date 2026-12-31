import type { MobileConfig } from '@stacksjs/types'
import process from 'node:process'

const envVars = typeof Bun !== 'undefined' ? Bun.env : process.env

/**
 * ProjectsHQ native iOS and Android configuration (Craft + STX).
 *
 * Shared top-level properties cascade to both platforms. Bundle/package ID
 * (`org.projectshq.app`), version, SDK targets, native renderer, screens dir,
 * system appearance/dark mode, app icon, orientations, URL scheme, and iOS
 * privacy manifest are inferred by Stacks 0.76.50+.
 */
export default {
  appName: 'ProjectsHQ',
  teamId: envVars.APPLE_TEAM_ID || '3JJRNQW6B7',
  buildNumber: envVars.GITHUB_RUN_NUMBER || '90',
  url: envVars.MOBILE_URL?.trim() || 'https://projectshq.org',
  nativeScreens: {
    '/': 'Boards',
    '/sprints': 'Sprints',
    '/inbox': 'Inbox',
    '/github': 'GitHub',
    '/settings': 'Settings',
  },
  tabs: [
    { id: '/', title: 'Projects', symbol: 'rectangle.3.group.fill' },
    { id: '/sprints', title: 'Cycles', symbol: 'flag.checkered' },
    { id: '/inbox', title: 'Inbox', symbol: 'tray.fill' },
    { id: '/github', title: 'GitHub', symbol: 'arrow.triangle.2.circlepath.circle.fill' },
    { id: '/settings', title: 'Settings', symbol: 'gearshape.fill' },
  ],
  backgroundColor: '#f6f7f9',
  backgroundColorDark: '#0b0c0e',
  tintColor: '#4a52d6',
  splash: {
    accent: '#4a52d6',
    size: 96,
    shape: 'rounded',
  },
  capabilities: {
    haptics: true,
    share: true,
    secureStorage: true,
    clipboard: true,
    deepLinks: true,
  },
  ios: {
    testFlightGroups: ['Team'],
    testFlightDelivery: 'upload',
    associatedDomains: ['applinks:projectshq.org'],
  },
  android: {
    notificationColor: '#4a52d6',
  },
} satisfies MobileConfig
