import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

export default defineModel({
  name: 'WorkspaceWebhook',
  table: 'workspace_webhooks',
  primaryKey: 'id',
  autoIncrement: true,
  traits: { useTimestamps: true },
  indexes: [
    { name: 'workspace_webhooks_ws_idx', columns: ['workspace_id', 'is_enabled'] },
  ],
  attributes: {
    workspace_id: { required: true, fillable: true, validation: { rule: schema.number().min(1) } },
    name: { required: true, fillable: true, validation: { rule: schema.string().max(120) } },
    url: { required: true, fillable: true, validation: { rule: schema.string().max(2048) } },
    secret_encrypted: { required: true, hidden: true, validation: { rule: schema.string() } },
    events_json: { fillable: true, default: '[]', validation: { rule: schema.string().optional() } },
    is_enabled: { fillable: true, default: true, validation: { rule: schema.boolean().optional() } },
    last_delivery_status: { nullable: true, fillable: true, validation: { rule: schema.string().max(255).optional() } },
    last_delivered_at: { nullable: true, fillable: true, validation: { rule: schema.string().max(64).optional() } },
    created_by: { nullable: true, fillable: true, validation: { rule: schema.number().min(1).optional() } },
  },
} as const)
