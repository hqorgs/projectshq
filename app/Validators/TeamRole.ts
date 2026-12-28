import { defineValidator } from '@stacksjs/validation'

/** Roles a ProjectsHQ team member can hold. */
export const TEAM_ROLES = ['owner', 'admin', 'member'] as const
export type TeamRoleName = typeof TEAM_ROLES[number]

export function isTeamRole(value: unknown): value is TeamRoleName {
  return typeof value === 'string' && (TEAM_ROLES as readonly string[]).includes(value)
}

/**
 * Validates a team role (`owner`, `admin`, or `member`).
 * Authorization for granting or demoting `owner` stays in the action.
 */
export default defineValidator<string>({
  name: 'TeamRole',
  message: 'Role must be owner, admin, or member.',
  runWhenEmpty: true,
  transform: value => typeof value === 'string' ? value.trim().toLowerCase() : '',
  validate: value => isTeamRole(value) || 'Role must be owner, admin, or member.',
})
