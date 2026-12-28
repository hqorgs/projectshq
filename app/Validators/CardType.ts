import { defineValidator } from '@stacksjs/validation'
import { cardTypes } from '../../resources/shared/contracts'

export type CardTypeName = typeof cardTypes[number]

export function isCardType(value: unknown): value is CardTypeName {
  return typeof value === 'string' && (cardTypes as readonly string[]).includes(value)
}

/**
 * Validates a ProjectsHQ card type (`task`, `bug`, `feature`, `epic`, or `issue`).
 */
export default defineValidator<unknown>({
  name: 'CardType',
  message: 'Choose an available card type.',
  runWhenEmpty: true,
  validate: value => isCardType(value) || 'Choose an available card type.',
})
