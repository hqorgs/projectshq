import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

export default defineModel({
  name: 'SavedView',
  table: 'saved_views',
  primaryKey: 'id',
  autoIncrement: true,
  traits: { useTimestamps: true },
  indexes: [
    { name: 'saved_views_ws_owner_idx', columns: ['workspace_id', 'owner_user_id', 'is_shared'] },
  ],
  attributes: {
    workspace_id: { required: true, fillable: true, validation: { rule: schema.number().min(1) } },
    board_id: { nullable: true, fillable: true, validation: { rule: schema.number().min(1).optional() } },
    owner_user_id: { required: true, fillable: true, validation: { rule: schema.number().min(1) } },
    is_shared: { fillable: true, default: false, validation: { rule: schema.boolean().optional() } },
    name: { required: true, fillable: true, validation: { rule: schema.string().max(120) } },
    icon: { nullable: true, fillable: true, validation: { rule: schema.string().max(80).optional() } },
    filters_json: { fillable: true, default: '{}', validation: { rule: schema.string().optional() } },
    display_json: { fillable: true, default: '{}', validation: { rule: schema.string().optional() } },
    position: { fillable: true, default: 0, validation: { rule: schema.number().min(0).optional() } },
  },
} as const)
