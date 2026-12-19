import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

export default defineModel({
  name: 'IntegrationCredential',
  table: 'integration_credentials',
  primaryKey: 'id',
  autoIncrement: true,
  traits: { useTimestamps: true },
  indexes: [
    { name: 'integration_credential_unique', columns: ['token_hash'], unique: true },
    { name: 'credential_workspace_idx', columns: ['workspace_id', 'project_slug'] },
  ],
  attributes: {
    workspace_id: { required: true, validation: { rule: schema.number() } },
    approver_id: { required: true, validation: { rule: schema.number() } },
    project_slug: { required: true, validation: { rule: schema.string() } },
    token_hash: { required: true, validation: { rule: schema.string() } },
    scope: { required: true, validation: { rule: schema.string() } },
    revoked_at: { nullable: true, validation: { rule: schema.string().optional() } },
    app_name: { required: true, validation: { rule: schema.string() } },
  },
} as const)
