import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

export default defineModel({
  name: 'DeploymentCard',
  table: 'deployment_cards',
  primaryKey: 'id',
  autoIncrement: true,
  traits: { useTimestamps: true },
  indexes: [
    { name: 'deployment_card_unique', columns: ['event_id', 'card_id'], unique: true },
    { name: 'deployment_card_idx', columns: ['card_id'] },
  ],
  attributes: {
    event_id: { required: true, validation: { rule: schema.number() } },
    card_id: { required: true, validation: { rule: schema.number() } },
  },
} as const)
