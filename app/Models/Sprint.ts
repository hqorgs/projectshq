import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

export default defineModel({
  name: 'Sprint',
  table: 'sprints',
  primaryKey: 'id',
  autoIncrement: true,

  traits: {
    useTimestamps: true,
  },

  belongsTo: ['Board'],
  hasMany: ['Card'],

  indexes: [
    { name: 'sprints_board_status_idx', columns: ['board_id', 'status'] },
  ],

  attributes: {
    board_id: {
      required: true,
      fillable: true,
      validation: { rule: schema.number().min(1) },
    },
    name: {
      required: true,
      fillable: true,
      validation: { rule: schema.string().min(1).max(120) },
      factory: () => 'Sprint 1',
    },
    goal: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.string().max(500).optional() },
    },
    status: {
      fillable: true,
      default: 'planned',
      validation: { rule: schema.enum(['planned', 'active', 'completed']) },
    },
    start_date: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.string().max(40).optional() },
    },
    end_date: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.string().max(40).optional() },
    },
  },
} as const)
