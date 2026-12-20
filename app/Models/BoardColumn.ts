import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

export default defineModel({
  name: 'BoardColumn',
  table: 'board_columns',
  primaryKey: 'id',
  autoIncrement: true,

  traits: {
    useTimestamps: true,
  },

  belongsTo: ['Board'],
  hasMany: ['Card'],

  indexes: [
    { name: 'board_columns_board_pos_idx', columns: ['board_id', 'position'] },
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
      validation: { rule: schema.string().min(1).max(80) },
      factory: () => 'To Do',
    },
    slug: {
      required: true,
      fillable: true,
      validation: { rule: schema.string().min(1).max(80) },
      factory: () => 'to-do',
    },
    color: {
      fillable: true,
      default: '#64748b',
      validation: { rule: schema.string().max(32).optional() },
    },
    position: {
      fillable: true,
      default: 0,
      validation: { rule: schema.number().min(0) },
    },
    wip_limit: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.number().min(0).optional() },
    },
    github_state_mapping: {
      fillable: true,
      default: 'open',
      validation: { rule: schema.enum(['open', 'closed', 'none']) },
    },
    github_label_mapping: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.string().max(80).optional() },
    },
    state_category: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.enum(['triage', 'backlog', 'unstarted', 'started', 'completed', 'canceled']).optional() },
    },
  },
} as const)
