import { resolve } from 'node:path'
import {
  extractSharedDesktopConfig,
  inferDesktopProjectDefaults,
  renderHostConfig,
  renderMacosEntitlements,
  resolveMacosDesktop,
  validateMacosDesktop,
} from '@stacksjs/desktop-build'
import { resolveAndroidMobileConfig, resolveIosMobileConfig } from '@stacksjs/mobile'
import { describe, expect, it } from 'bun:test'
import { probeMobileProjectDefaults } from '../../node_modules/@stacksjs/actions/dist/build/mobile-project-defaults.js'
import desktopConfig from '../../config/desktop'
import mobileConfig from '../../config/mobile'
import appConfig from '../../config/app'
import emailConfig from '../../config/email'

const ROOT = resolve(import.meta.dir, '../..')

describe('minimal Stacks 0.76.50 project configs', () => {
  it('resolves complete macOS desktop config from minimal config/desktop.ts', () => {
    const inferred = inferDesktopProjectDefaults(ROOT, {})
    const resolved = resolveMacosDesktop(desktopConfig.macos!, '1.0.0', {
      shared: extractSharedDesktopConfig(desktopConfig),
      inferred,
    })

    expect(validateMacosDesktop(resolved)).toEqual([])
    expect(resolved.appName).toBe('ProjectsHQ')
    expect(resolved.bundleId).toBe('org.projectshq.app')
    expect(resolved.version).toBe('1.0.0')
    expect(resolved.minimumSystemVersion).toBe('13.0')
    expect(resolved.category).toBe('public.app-category.productivity')
    expect(resolved.nativeScreensDir).toBe('resources/native/desktop')
    expect(resolved.nativeScreens).toEqual(['Main', 'Settings'])
    expect(resolved.initialScreen).toBe('Main')
    expect(resolved.urlSchemes).toEqual(['projectshq'])
    expect(resolved.icon).toBe('resources/desktop/icon.png')
    expect(resolved.sandbox).toBe(true)
    expect(resolved.privacy?.accessedApiTypes).toEqual([
      { type: 'NSPrivacyAccessedAPICategoryUserDefaults', reasons: ['CA92.1'] },
    ])

    const entitlements = renderMacosEntitlements(resolved, 'app-store')
    expect(entitlements).toContain('com.apple.security.cs.allow-jit')
    expect(entitlements).toContain('com.apple.security.files.user-selected.read-write')

    const host = JSON.parse(renderHostConfig(resolved, 'developer-id'))
    expect(host.splash?.preloadScreens).toEqual(['Settings'])
    expect(host.prewarmWindows).toEqual([
      expect.objectContaining({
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
      }),
    ])
  })

  it('resolves complete iOS and Android configs from shared config/mobile.ts', () => {
    const inferred = probeMobileProjectDefaults(ROOT)
    const ios = resolveIosMobileConfig(mobileConfig, { env: {}, inferred })
    const android = resolveAndroidMobileConfig(mobileConfig, { env: {}, inferred })

    expect(ios.appName).toBe('ProjectsHQ')
    expect(ios.bundleId).toBe('org.projectshq.app')
    expect(ios.version).toBe('1.0.0')
    expect(ios.deploymentTarget).toBe('16.0')
    expect(ios.renderer).toBe('native')
    expect(ios.nativeScreensDir).toBe('resources/native/mobile')
    expect(ios.appearance).toBe('system')
    expect(ios.darkMode).toBe(true)
    expect(ios.appIcon).toBe('resources/desktop/icon.png')
    expect(ios.urlSchemes).toEqual(['projectshq'])
    expect(ios.orientations).toEqual(['portrait', 'portrait-upside-down', 'landscape-left', 'landscape-right'])
    expect(ios.associatedDomains).toEqual(['applinks:projectshq.org'])
    expect(ios.privacy?.accessedApiTypes).toEqual([
      { type: 'NSPrivacyAccessedAPICategoryUserDefaults', reasons: ['CA92.1'] },
    ])

    expect(android.appName).toBe('ProjectsHQ')
    expect(android.packageName).toBe('org.projectshq.app')
    expect(android.version).toBe('1.0.0')
    expect(android.minSdk).toBe(26)
    expect(android.targetSdk).toBe(35)
    expect(android.renderer).toBe('native')
    expect(android.nativeScreensDir).toBe('resources/native/mobile')
    expect(android.appearance).toBe('system')
    expect(android.darkMode).toBe(true)
    expect(android.appIcon).toBe('resources/desktop/icon.png')
    expect(android.urlSchemes).toEqual(['projectshq'])
    expect(android.notificationColor).toBe('#4a52d6')
  })

  it('keeps explicit project identity in minimal app and email configs', () => {
    expect(appConfig.name).toBe('ProjectsHQ')
    expect(appConfig.seo && typeof appConfig.seo === 'object' && appConfig.seo.sitemap && typeof appConfig.seo.sitemap === 'object' && appConfig.seo.sitemap.include?.length).toBeGreaterThan(0)
    expect(emailConfig.from?.name).toBe('ProjectsHQ')
    expect(emailConfig.server?.enabled).toBe(false)
  })
})
