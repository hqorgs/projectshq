import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

export default defineModel({
  name: 'WorkspaceWebhookDelivery',
  table: 'workspace_webhook_deliveries',
  primaryKey: 'id',
  autoIncrement: true,
  indexes: [
    { name: 'workspace_webhook_deliveries_hook_idx', columns: ['webhook_id', 'id'] },
  ],
  attributes: {
    webhook_id: { required: true, fillable: true, validation: { rule: schema.number().min(1) } },
    workspace_id: { required: true, fillable: true, validation: { rule: schema.number().min(1) } },
    event_type: { required: true, fillable: true, validation: { rule: schema.string().max(80) } },
    status: { required: true, fillable: true, validation: { rule: schema.string().max(32) } },
    http_status: { nullable: true, fillable: true, validation: { rule: schema.number().min(0).optional() } },
    error: { nullable: true, fillable: true, validation: { rule: schema.string().optional() } },
    delivered_at: { required: true, fillable: true, validation: { rule: schema.string().max(64) } },
  },
} as const)
