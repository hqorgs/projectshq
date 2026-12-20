import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

export default defineModel({
  name: 'ActivityLog',
  table: 'activity_logs',
  primaryKey: 'id',
  autoIncrement: true,

  traits: {
    useTimestamps: true,
  },

  belongsTo: ['Workspace'],

  indexes: [
    { name: 'activity_logs_workspace_idx', columns: ['workspace_id'] },
    { name: 'activity_logs_card_idx', columns: ['card_id'] },
  ],

  attributes: {
    workspace_id: {
      required: true,
      fillable: true,
      validation: { rule: schema.number().min(1) },
    },
    board_id: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.number().min(1).optional() },
    },
    card_id: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.number().min(1).optional() },
    },
    actor_user_id: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.number().min(1).optional() },
    },
    actor_name: {
      required: true,
      fillable: true,
      validation: { rule: schema.string().min(1).max(120) },
    },
    action: {
      required: true,
      fillable: true,
      validation: { rule: schema.string().min(1).max(80) },
    },
    summary: {
      required: true,
      fillable: true,
      validation: { rule: schema.string().min(1).max(500) },
    },
    metadata_json: {
      fillable: true,
      default: '{}',
      validation: { rule: schema.string().optional() },
    },
  },
} as const)
