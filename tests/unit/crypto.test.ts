import { describe, expect, it } from 'bun:test'
import { decryptSecret, encryptSecret, maskSecret } from '../../app/Support/crypto'

describe('crypto secret helpers', () => {
  it('encrypts and decrypts GitHub tokens cleanly', () => {
    const raw = 'ghp_1234567890abcdefghijklmnop'
    const enc = encryptSecret(raw)
    expect(enc).not.toBe(raw)
    expect(enc.startsWith('enc:v1:')).toBe(true)
    expect(decryptSecret(enc)).toBe(raw)
  })

  it('is idempotent when encrypting an already encrypted string', () => {
    const enc = encryptSecret('github_pat_secret_value')
    expect(encryptSecret(enc)).toBe(enc)
  })

  it('returns empty string if ciphertext is tampered with', () => {
    const enc = encryptSecret('ghp_valid_token_value')
    const tampered = `${enc.slice(0, -4)}XXXX`
    expect(decryptSecret(tampered)).toBe('')
  })

  it('masks tokens safely for UI display', () => {
    expect(maskSecret('ghp_1234567890abcdef')).toBe('ghp_12••••••cdef')
    expect(maskSecret('short')).toBe('••••••••')
  })
})
