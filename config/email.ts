import type { EmailConfig } from '@stacksjs/types'
import { env } from '@stacksjs/env'

export default {
  from: {
    name: env.MAIL_FROM_NAME || 'ProjectsHQ',
    address: env.MAIL_FROM_ADDRESS || 'noreply@projectshq.org',
  },
  domain: env.MAIL_DOMAIN || env.APP_DOMAIN || 'projectshq.org',
  url: env.APP_URL || 'https://projectshq.org',
  server: {
    // Explicit opt-in: keep the framework mail server reconciliation off.
    enabled: false,
  },
} satisfies EmailConfig
