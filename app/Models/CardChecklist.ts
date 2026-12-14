import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

export default defineModel({
  name: 'CardChecklist',
  table: 'card_checklists',
  primaryKey: 'id',
  autoIncrement: true,

  traits: {
    useTimestamps: true,
  },

  belongsTo: ['Card'],

  indexes: [
    { name: 'card_checklists_card_pos_idx', columns: ['card_id', 'position'] },
  ],

  attributes: {
    card_id: {
      required: true,
      fillable: true,
      validation: { rule: schema.number().min(1) },
    },
    title: {
      required: true,
      fillable: true,
      validation: { rule: schema.string().min(1).max(255) },
    },
    is_completed: {
      fillable: true,
      default: false,
      validation: { rule: schema.boolean().optional() },
    },
    position: {
      fillable: true,
      default: 0,
      validation: { rule: schema.number().min(0) },
    },
  },
} as const)
