import { connectWithBearerToken, registerAccount, signInWithCredentials } from '../projectshq-client'

export type AuthMode = 'login' | 'register' | 'token'

export const authOptions = [
  { label: 'Sign In', value: 'login' },
  { label: 'Create Account', value: 'register' },
  { label: 'Access Token', value: 'token' },
]

export function submitLabel(mode: AuthMode, busy: boolean): string {
  if (busy)
    return 'Connecting…'
  if (mode === 'token')
    return 'Connect with Token'
  return mode === 'register' ? 'Create Account' : 'Sign In'
}

interface AccountForm {
  url: string
  name: string
  email: string
  password: string
  token: string
}

export function connectAccount(mode: AuthMode, form: AccountForm) {
  const { name, url, email, password, token } = form
  if (mode === 'token')
    return connectWithBearerToken({ url, name, token })
  if (!email.trim())
    throw new Error('Enter your email address.')
  if (!password)
    throw new Error('Enter your password.')
  if (mode === 'register')
    return registerAccount({ url, name, email, password })
  return signInWithCredentials({ url, email, password })
}
