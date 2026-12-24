import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

export default defineModel({
  name: 'GithubWebhookDelivery',
  table: 'github_webhook_deliveries',
  primaryKey: 'id',
  autoIncrement: true,
  indexes: [
    { name: 'github_webhook_deliveries_delivery_uidx', columns: ['delivery_id'], unique: true },
    { name: 'github_webhook_deliveries_conn_idx', columns: ['connection_id', 'id'] },
  ],
  attributes: {
    connection_id: { nullable: true, fillable: true, validation: { rule: schema.number().min(1).optional() } },
    delivery_id: { required: true, fillable: true, validation: { rule: schema.string().max(255) } },
    event_type: { required: true, fillable: true, validation: { rule: schema.string().max(80) } },
    repo_full_name: { nullable: true, fillable: true, validation: { rule: schema.string().max(255).optional() } },
    status: { fillable: true, default: 'received', validation: { rule: schema.string().max(32).optional() } },
    error: { nullable: true, fillable: true, validation: { rule: schema.string().optional() } },
    received_at: { nullable: true, fillable: true, validation: { rule: schema.string().max(64).optional() } },
    processed_at: { nullable: true, fillable: true, validation: { rule: schema.string().max(64).optional() } },
  },
} as const)
