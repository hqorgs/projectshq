// Native Buddy command: `./buddy auth:token --email chris@stacksjs.com [--name desktop] [--scopes *] [--json]`
import process from 'node:process'
import { createToken, normalizeAuthEmail } from '@stacksjs/auth'
import { defineCommand } from '@stacksjs/cli'
import { db } from '@stacksjs/database'
import { ExitCode } from '@stacksjs/types'

interface AuthTokenOptions {
  email?: string
  name?: string
  scopes?: string
  expiresInMinutes?: number
  json?: boolean
}

export interface MintedCliToken {
  access_token: string
  token_type: 'Bearer'
  token_id: number
  name: string
  scopes: string[]
  expires_at: string | null
  user: {
    id: number
    name: string
    email: string
  }
}

const DEFAULT_CLI_TOKEN_EXPIRY_MINUTES = 60 * 24 * 365 // 365 days

export async function mintPersonalAccessTokenByEmail(options: {
  email: string
  name?: string
  scopes?: string[]
  expiresInMinutes?: number
}): Promise<MintedCliToken> {
  const email = normalizeAuthEmail(options.email)
  if (!email)
    throw new Error('A valid --email address is required.')

  const user = await db
    .selectFrom('users')
    .select(['id', 'name', 'email'])
    .where('email', '=', email)
    .executeTakeFirst() as { id: number, name: string | null, email: string } | undefined

  if (!user)
    throw new Error(`No user found with email ${email}.`)

  const tokenName = (options.name || 'buddy-cli-token').trim() || 'buddy-cli-token'
  const scopes = options.scopes && options.scopes.length > 0 ? options.scopes : ['*']
  const effectiveExpiry = options.expiresInMinutes && Number.isFinite(options.expiresInMinutes)
    ? Math.max(1, Math.floor(options.expiresInMinutes))
    : DEFAULT_CLI_TOKEN_EXPIRY_MINUTES

  const result = await createToken(Number(user.id), tokenName, scopes, {
    expiresInMinutes: effectiveExpiry,
  })

  return {
    access_token: result.plainTextToken,
    token_type: 'Bearer',
    token_id: Number(result.accessToken.id),
    name: result.accessToken.name,
    scopes: result.accessToken.scopes,
    expires_at: result.accessToken.expiresAt ? result.accessToken.expiresAt.toISOString() : null,
    user: {
      id: Number(user.id),
      name: String(user.name || user.email),
      email: String(user.email),
    },
  }
}

export default defineCommand((cli) => {
  cli
    .command('auth:mint-token', 'Mint a personal access token for an existing user (e.g. to connect native apps)')
    .alias('token:mint')
    .option('--email <email>', 'User email address')
    .option('--name <name>', 'Token label', { default: 'native-desktop' })
    .option('--scopes <scopes>', 'Comma-separated scopes', { default: '*' })
    .option('--expires-in-minutes <minutes>', 'Token expiry in minutes (default: 525600 / 365 days)')
    .option('--json', 'Output machine-readable JSON', { default: false })
    .action(async (options: AuthTokenOptions) => {
      try {
        const email = String(options.email || '').trim()
        if (!email) {
          console.error('Error: --email is required (example: ./buddy auth:mint-token --email chris@stacksjs.com)')
          process.exit(ExitCode.FatalError)
        }

        const scopes = String(options.scopes || '*')
          .split(',')
          .map(s => s.trim())
          .filter(Boolean)

        const expiresInMinutes = options.expiresInMinutes !== undefined
          ? Number(options.expiresInMinutes)
          : undefined

        const minted = await mintPersonalAccessTokenByEmail({
          email,
          name: options.name,
          scopes,
          expiresInMinutes,
        })

        if (options.json) {
          console.log(JSON.stringify(minted))
        }
        else {
          console.log(`Minted token "${minted.name}" for ${minted.user.email} (user #${minted.user.id})`)
          console.log(minted.access_token)
        }
        process.exit(ExitCode.Success)
      }
      catch (error) {
        console.error(`Error: ${error instanceof Error ? error.message : String(error)}`)
        process.exit(ExitCode.FatalError)
      }
    })

  cli
    .command('auth:list-tokens', 'List personal access tokens for a user')
    .option('--email <email>', 'User email address')
    .option('--json', 'Output machine-readable JSON', { default: false })
    .action(async (options: { email?: string, json?: boolean }) => {
      try {
        const email = normalizeAuthEmail(String(options.email || '').trim())
        if (!email) {
          console.error('Error: --email is required')
          process.exit(ExitCode.FatalError)
        }
        const rows = (await db.unsafe(
          `SELECT t.id, t.name, t.scopes, t.expires_at, t.created_at, t.updated_at
             FROM oauth_access_tokens t
             JOIN users u ON u.id = COALESCE(t.tokenable_id, t.user_id)
            WHERE LOWER(u.email) = LOWER(?) AND t.revoked = 0
            ORDER BY t.id DESC`,
          [email],
        )) as unknown as Array<Record<string, unknown>>
        if (options.json)
          console.log(JSON.stringify({ email, tokens: rows ?? [] }))
        else
          console.table(rows ?? [])
        process.exit(ExitCode.Success)
      }
      catch (error) {
        console.error(`Error: ${error instanceof Error ? error.message : String(error)}`)
        process.exit(ExitCode.FatalError)
      }
    })

  cli
    .command('auth:revoke-token', 'Revoke a personal access token by ID')
    .option('--id <id>', 'Token ID to revoke')
    .action(async (options: { id?: string | number }) => {
      try {
        const tokenId = Number(options.id)
        if (!Number.isSafeInteger(tokenId) || tokenId <= 0) {
          console.error('Error: a valid numeric --id is required')
          process.exit(ExitCode.FatalError)
        }
        const updated = (await db.unsafe(
          'UPDATE oauth_access_tokens SET revoked = 1, updated_at = ? WHERE id = ? AND revoked = 0 RETURNING id',
          [new Date().toISOString(), tokenId],
        )) as unknown as Array<{ id: number }>
        if (!updated?.length) {
          console.error(`Error: token #${tokenId} was not found or is already revoked.`)
          process.exit(ExitCode.FatalError)
        }
        console.log(`Revoked token #${tokenId}.`)
        process.exit(ExitCode.Success)
      }
      catch (error) {
        console.error(`Error: ${error instanceof Error ? error.message : String(error)}`)
        process.exit(ExitCode.FatalError)
      }
    })

  return cli
})
