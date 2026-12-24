import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

export default defineModel({
  name: 'BoardTemplate',
  table: 'board_templates',
  primaryKey: 'id',
  autoIncrement: true,
  traits: { useTimestamps: true },
  indexes: [
    { name: 'board_templates_board_idx', columns: ['board_id'] },
  ],
  attributes: {
    board_id: { required: true, fillable: true, validation: { rule: schema.number().min(1) } },
    name: { required: true, fillable: true, validation: { rule: schema.string().max(120) } },
    title_prefix: { nullable: true, fillable: true, validation: { rule: schema.string().max(120).optional() } },
    description: { nullable: true, fillable: true, validation: { rule: schema.string().optional() } },
    default_priority: { fillable: true, default: 'medium', validation: { rule: schema.enum(['urgent', 'high', 'medium', 'low']).optional() } },
    default_card_type: { fillable: true, default: 'task', validation: { rule: schema.enum(['task', 'bug', 'feature', 'epic', 'issue']).optional() } },
    labels_json: { fillable: true, default: '[]', validation: { rule: schema.string().optional() } },
    checklist_json: { fillable: true, default: '[]', validation: { rule: schema.string().optional() } },
    created_by: { nullable: true, fillable: true, validation: { rule: schema.number().min(1).optional() } },
  },
} as const)
