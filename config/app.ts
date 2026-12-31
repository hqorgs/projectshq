import type { AppConfig } from '@stacksjs/types'
import { env } from '@stacksjs/env'
import { dynamicPages } from '../resources/data/navigation'

/**
 * Application configuration.
 *
 * Standard defaults (UTC timezone, English locale, AES-256-CBC cipher, empty
 * redirect/exclude/disallow lists, docMode off) come from @stacksjs/config.
 */
export default {
  name: env.APP_NAME ?? 'ProjectsHQ',
  description: 'Project management, Kanban boards, sprints, and automatic two-way GitHub Issues sync.',
  env: env.APP_ENV ?? 'local',
  url: env.APP_URL ?? 'https://projectshq.org',
  debug: env.DEBUG ?? false,
  key: env.APP_KEY,

  maintenanceMode: env.APP_MAINTENANCE ?? false,
  comingSoonMode: env.APP_COMING_SOON ?? false,
  comingSoonSecret: env.APP_COMING_SOON_SECRET ?? '',

  seo: {
    sitemap: {
      include: dynamicPages,
    },
  },
} satisfies AppConfig
