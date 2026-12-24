import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

export default defineModel({
  name: 'InboxItemState',
  table: 'inbox_item_states',
  primaryKey: 'id',
  autoIncrement: true,
  traits: { useTimestamps: true },
  indexes: [
    { name: 'inbox_item_states_user_activity_uidx', columns: ['user_id', 'activity_log_id'], unique: true },
    { name: 'inbox_item_states_user_ws_idx', columns: ['user_id', 'workspace_id', 'archived_at', 'snoozed_until'] },
  ],
  attributes: {
    user_id: { required: true, fillable: true, validation: { rule: schema.number().min(1) } },
    workspace_id: { required: true, fillable: true, validation: { rule: schema.number().min(1) } },
    activity_log_id: { required: true, fillable: true, validation: { rule: schema.number().min(1) } },
    read_at: { nullable: true, fillable: true, validation: { rule: schema.string().max(64).optional() } },
    archived_at: { nullable: true, fillable: true, validation: { rule: schema.string().max(64).optional() } },
    snoozed_until: { nullable: true, fillable: true, validation: { rule: schema.string().max(64).optional() } },
  },
} as const)
