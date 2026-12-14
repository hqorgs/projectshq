import type { LibraryConfig } from '@stacksjs/types'

/**
 * ProjectsHQ is an application rather than a published library package.
 * Setting `releaseable: false` keeps `buddy release:prepare` a clean no-op in CI.
 */
export default {
  releaseable: false,
} satisfies LibraryConfig
