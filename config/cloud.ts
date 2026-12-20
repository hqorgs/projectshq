import type { CloudConfig as TsCloudConfig } from '@stacksjs/ts-cloud'
import type { CloudConfig } from '@stacksjs/types'
import { env } from '@stacksjs/env'

const APP_SLUG = 'projectshq'
const APP_DOMAIN = env.APP_DOMAIN || 'projectshq.org'

/**
 * Loopback ports verified unused on the shared HQ server (184.197.11.148)
 * via live `ss -lntp` (highest neighbor is hqorgs at 3560/3568).
 */
const PORT_MAIN = 3570
const PORT_API = 3578

/**
 * Persistent local SQLite state directory outside atomic release folders
 * so deploys never replace or prune user data.
 */
const DATA_DIR = `/var/lib/${APP_SLUG}`

const sqliteEnv = {
  DB_CONNECTION: 'sqlite',
  DB_DATABASE: `${DATA_DIR}/stacks.sqlite`,
  DB_DATABASE_PATH: `${DATA_DIR}/stacks.sqlite`,
  DB_SNAPSHOT_PATH: `${DATA_DIR}/db-snapshot`,
  CACHE_DRIVER: 'sqlite',
  CACHE_SQLITE_PATH: `${DATA_DIR}/cache.sqlite`,
}

const optionalSecrets = Object.fromEntries(
  Object.entries({
    GITHUB_TOKEN: env.GITHUB_TOKEN || '',
    GITHUB_WEBHOOK_SECRET: env.GITHUB_WEBHOOK_SECRET || '',
    PROJECTSHQ_GITHUB_WORKSPACE: env.PROJECTSHQ_GITHUB_WORKSPACE || '',
    PROJECTSHQ_PROVISION_WORKSPACE: env.PROJECTSHQ_PROVISION_WORKSPACE || '',
    PROJECTSHQ_PROVISION_TEAM: env.PROJECTSHQ_PROVISION_TEAM || '',
    PROJECTSHQ_PROVISION_TOKEN: env.PROJECTSHQ_PROVISION_TOKEN || '',
    PROJECTSHQ_PROVISION_SIGNING_SECRET: env.PROJECTSHQ_PROVISION_SIGNING_SECRET || '',
  }).filter(([, v]) => Boolean(v)),
)

export const tsCloud: TsCloudConfig = {
  project: {
    name: APP_SLUG,
    slug: APP_SLUG,
    region: 'us-east-1',
  },

  stateDir: 'storage/cloud',

  cloud: {
    provider: 'ssh',
    attachTo: 'hq',
  },

  ssh: {
    hosts: [{ host: '184.197.11.148', user: 'ubuntu' }],
    publicIp: '184.197.11.148',
    sudo: true,
    hostKey: 'accept-new',
  },

  mode: 'server',

  environments: {
    production: {
      type: 'production',
      deployBranch: 'main',
      region: 'us-east-1',
      variables: {
        APP_ENV: 'production',
        NODE_ENV: 'production',
        LOG_LEVEL: 'info',
      },
    },
  },

  infrastructure: {
    // Domain is registered at Porkbun; buddy deploy creates the Cloudflare zone,
    // copies & verifies DNS records, delegates nameservers at Porkbun, and
    // proxies traffic through Cloudflare onto the shared HQ origin.
    dns: {
      provider: 'cloudflare',
      domain: APP_DOMAIN,
      registrar: {
        provider: 'porkbun',
        proxied: [
          APP_DOMAIN,
          `www.${APP_DOMAIN}`,
        ],
      },
      zone: {
        ssl: 'strict',
        alwaysUseHttps: true,
        minTlsVersion: '1.2',
      },
    },

    compute: {
      instances: 1,
      size: 'small',
      disk: {
        size: 20,
        type: 'ssd',
        encrypted: true,
      },
      webServer: 'rpx',
      proxy: {
        engine: 'rpx',
        onDemandTls: true,
        cdn: {
          provider: 'cloudflare',
          frontedHosts: [APP_DOMAIN, `www.${APP_DOMAIN}`],
          cloudflare: {
            settings: {
              ssl: 'strict',
              alwaysUseHttps: true,
              minTlsVersion: '1.2',
              brotli: true,
              http3: true,
              emailObfuscation: false,
            },
            cache: {
              assetEdgeTtl: 2592000,
              assetBrowserTtl: 86_400,
              documentEdgeTtl: 0,
              bypassPaths: ['/api/'],
            },
            purgeOnDeploy: true,
            // The shared HQ box accepts port 443 from Cloudflare edge IPs only,
            // and the origin TLS certificate is already issued on the host.
            skipOriginProbe: true,
          },
        },
      },
    },
  },

  sites: {
    main: {
      root: '.',
      path: '/',
      domain: APP_DOMAIN,
      start: 'bun --smol node_modules/@stacksjs/buddy/dist/serve-entry.js',
      port: PORT_MAIN,
      healthCheck: { path: '/api/health' },
      scheduler: true,
      memoryHigh: '256M',
      memoryMax: '512M',
      preStart: [
        'bun install --frozen-lockfile',
        `mkdir -p ${DATA_DIR}/db-snapshot ${DATA_DIR}/storage`,
        'bun node_modules/@stacksjs/buddy/dist/cli.js migrate --no-generate',
      ],
      sharedPaths: [
        { path: 'storage/app', target: `${DATA_DIR}/storage`, seed: true },
      ],
      env: {
        HOST: '127.0.0.1',
        APP_ENV: 'production',
        NODE_ENV: 'production',
        APP_NAME: 'ProjectsHQ',
        APP_DOMAIN,
        APP_URL: `https://${APP_DOMAIN}`,
        APP_KEY: env.APP_KEY || '',
        PORT_API: String(PORT_API),
        API_URL: `http://127.0.0.1:${PORT_API}`,
        STACKS_DEFAULT_ROUTES: 'auth',
        SEARCH_ENGINE_DRIVER: 'database',
        ...sqliteEnv,
        ...optionalSecrets,
      },
    },

    www: {
      domain: `www.${APP_DOMAIN}`,
      redirect: `https://${APP_DOMAIN}`,
    },

    api: {
      root: '.',
      start: 'bun --smol node_modules/@stacksjs/actions/dist/serve/api.js',
      port: PORT_API,
      healthCheck: { path: '/api/health' },
      memoryHigh: '192M',
      memoryMax: '384M',
      preStart: ['bun install --frozen-lockfile'],
      sharedPaths: [
        { path: 'storage/app', target: `${DATA_DIR}/storage`, seed: false },
      ],
      env: {
        HOST: '127.0.0.1',
        APP_ENV: 'production',
        NODE_ENV: 'production',
        APP_NAME: 'ProjectsHQ',
        APP_DOMAIN,
        APP_URL: `https://${APP_DOMAIN}`,
        APP_KEY: env.APP_KEY || '',
        PORT_API: String(PORT_API),
        STACKS_DEFAULT_ROUTES: 'auth',
        SEARCH_ENGINE_DRIVER: 'database',
        ...sqliteEnv,
        ...optionalSecrets,
      },
    },
  },
}

const config: CloudConfig = {}

export default config
