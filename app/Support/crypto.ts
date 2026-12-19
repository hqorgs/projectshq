import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import process from 'node:process'

const PREFIX = 'enc:v1:'

// A throwaway key is safe only in the isolated test process. Real credentials
// must survive restarts and use the same explicit key in the API and scheduler.
const testKey = randomBytes(32).toString('base64')

export function assertGitHubKey(): string {
  const secret = process.env.APP_KEY
  if (secret?.trim())
    return secret
  if (process.env.APP_ENV === 'test' && process.env.NODE_ENV === 'test')
    return testKey
  throw new Error('Set APP_KEY before connecting GitHub. Run ./buddy key:generate and configure the same key for the scheduler.')
}

function deriveKey(): Buffer {
  const secret = assertGitHubKey()
  return createHash('sha256').update(secret).digest()
}

/** Encrypt a sensitive string (such as a GitHub PAT or webhook secret) using AES-256-GCM. */
export function encryptSecret(plaintext: string): string {
  if (!plaintext)
    return ''
  const key = deriveKey()
  if (plaintext.startsWith(PREFIX) && decryptSecret(plaintext))
    return plaintext
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `${PREFIX}${iv.toString('base64')}.${tag.toString('base64')}.${encrypted.toString('base64')}`
}

/** Decrypt a previously encrypted secret; passes through legacy plaintext values cleanly. */
export function decryptSecret(stored: string | null | undefined): string {
  if (!stored)
    return ''
  if (!stored.startsWith(PREFIX))
    return stored
  const payload = stored.slice(PREFIX.length)
  const [ivB64, tagB64, dataB64] = payload.split('.')
  if (!ivB64 || !tagB64 || !dataB64)
    return ''
  try {
    const iv = Buffer.from(ivB64, 'base64')
    const tag = Buffer.from(tagB64, 'base64')
    const data = Buffer.from(dataB64, 'base64')
    const decipher = createDecipheriv('aes-256-gcm', deriveKey(), iv)
    decipher.setAuthTag(tag)
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8')
  }
  catch {
    return ''
  }
}

/** Mask a token for safe display in UI and API responses. */
export function maskSecret(token: string): string {
  if (!token)
    return ''
  if (token.length <= 10)
    return '••••••••'
  return `${token.slice(0, 6)}••••••${token.slice(-4)}`
}
