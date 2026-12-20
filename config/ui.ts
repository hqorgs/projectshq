import type { UiConfig } from '@stacksjs/types'
import app from './app'

export default {
  root: 'resources',
  stateDir: 'storage/framework/stx',
  inlineGeneratedCssBytes: 200_000,
  lazyIslandRuntime: true,
  componentsDir: 'components',
  plugins: ['@stacksjs/defaults/stx-components-plugin.ts'],
  layoutsDir: 'views/layouts',
  partialsDir: 'partials',
  defaultTitle: app.name,
  router: {
    container: 'main',
    interceptAllLinks: false,
  },
  app: {
    colorMode: {
      storageKey: 'projectshq_theme',
      attribute: 'data-theme',
      darkClass: 'dark',
      initialMode: 'auto',
    },
    head: { title: app.name },
  },
  seo: {
    enabled: true,
    socialPreview: true,
    defaultConfig: {
      title: app.name,
      description: app.description || app.name,
    },
  },
} satisfies UiConfig
