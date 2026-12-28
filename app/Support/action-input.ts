import type { ActionValidations } from '@stacksjs/actions'
import { validateActionPayload } from '@stacksjs/router/action-validation'

export type CheckedInput<T> =
  | { ok: true, value: T }
  | { ok: false, field: string, message: string }

/**
 * Run Stacks built-in and `app/Validators/*` rules over input an action has
 * already read, from inside `handle()`.
 *
 * Checking here preserves each action's authorization order (`401`/`403`
 * before `422`) and its existing `{ error, errors }` response shape while
 * routing validation through the framework's validator registry.
 */
export async function checkInput<T extends Record<string, unknown>>(
  data: Record<string, unknown>,
  validations: ActionValidations,
): Promise<CheckedInput<T>> {
  const result = await validateActionPayload(data, validations)
  if (result.valid)
    return { ok: true, value: result.validated as T }

  for (const field of Object.keys(validations)) {
    const message = result.errors[field]?.[0]
    if (message)
      return { ok: false, field, message }
  }

  const [field, messages] = Object.entries(result.errors)[0] ?? ['input', []]
  return { ok: false, field, message: messages[0] ?? 'Invalid input.' }
}
