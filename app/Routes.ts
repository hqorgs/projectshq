import type { RouteDefinition } from '@stacksjs/router'
import defaultRoutes from '@stacksjs/defaults/app/Routes.ts'

export type { RouteDefinition, RouteRegistry } from '@stacksjs/router'

export default {
  ...defaultRoutes,
  hq: { path: 'hq', prefix: '' },
} satisfies Record<string, string | RouteDefinition>
