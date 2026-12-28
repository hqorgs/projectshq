import { defineValidator } from '@stacksjs/validation'

// GitHub usernames allow alphanumeric characters and single internal hyphens (1-39 chars; no underscores).
const GITHUB_HANDLE_PATTERN = /^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i

export function normalizeGithubHandle(value: unknown): string {
  return typeof value === 'string' ? value.trim().replace(/^@/, '') : ''
}

export function isGithubHandle(value: string): boolean {
  return GITHUB_HANDLE_PATTERN.test(value)
}

/**
 * Validates a GitHub username (`@octocat` or `octocat`).
 * Trims whitespace and strips an optional leading `@` before checking rules.
 */
export default defineValidator<string>({
  name: 'GithubHandle',
  message: 'Enter a valid GitHub username (letters, numbers, single hyphens, max 39 chars).',
  runWhenEmpty: true,
  transform: value => normalizeGithubHandle(value),
  validate: value => isGithubHandle(value) || 'Enter a valid GitHub username (letters, numbers, single hyphens, max 39 chars).',
})
