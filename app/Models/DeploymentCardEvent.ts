import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

export default defineModel({
  name: 'DeploymentCardEvent',
  table: 'deployment_card_events',
  primaryKey: 'id',
  autoIncrement: true,
  traits: { useTimestamps: true },
  indexes: [
    { name: 'deployment_delivery_unique', columns: ['workspace_id', 'project_slug', 'delivery_id'], unique: true },
  ],
  attributes: {
    workspace_id: { required: true, validation: { rule: schema.number() } },
    project_slug: { required: true, validation: { rule: schema.string() } },
    delivery_id: { required: true, validation: { rule: schema.string() } },
    issue_keys_json: { required: true, validation: { rule: schema.string() } },
    pr_number: { nullable: true, validation: { rule: schema.number().optional() } },
    commit_sha: { required: true, validation: { rule: schema.string() } },
    environment: { required: true, validation: { rule: schema.string() } },
    preview_url: { nullable: true, validation: { rule: schema.string().optional() } },
    status: { required: true, validation: { rule: schema.string() } },
    synced_at: { required: true, validation: { rule: schema.string() } },
  },
} as const)
