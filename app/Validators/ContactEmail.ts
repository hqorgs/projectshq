import { defineValidator } from '@stacksjs/validation'

export const CONTACT_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function normalizeContactEmail(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

export function isContactEmail(value: string): boolean {
  return value.length > 0 && value.length <= 255 && CONTACT_EMAIL_PATTERN.test(value)
}

/**
 * Email address for team invitations and contact flows.
 * Trims and lowercases before validating length and address shape.
 */
export default defineValidator<string>({
  name: 'ContactEmail',
  message: 'Enter a valid email address.',
  runWhenEmpty: true,
  transform: value => normalizeContactEmail(value),
  validate: value => isContactEmail(value) || 'Enter a valid email address.',
})
