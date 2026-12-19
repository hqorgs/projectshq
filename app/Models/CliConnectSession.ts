import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

export default defineModel({
  name: 'CliConnectSession',
  table: 'cli_connect_sessions',
  primaryKey: 'id',
  autoIncrement: true,
  traits: { useTimestamps: true },
  indexes: [
    { name: 'cli_session_code_unique', columns: ['code'], unique: true },
    { name: 'cli_session_expiry', columns: ['expires_at'] },
  ],
  attributes: {
    code: { required: true, validation: { rule: schema.string() } },
    confirm_code: { required: true, validation: { rule: schema.string() } },
    app_name: { required: true, validation: { rule: schema.string() } },
    status: { required: true, validation: { rule: schema.string() } },
    key_value: { nullable: true, validation: { rule: schema.string().optional() } },
    read_key_value: { nullable: true, validation: { rule: schema.string().optional() } },
    expires_at: { required: true, validation: { rule: schema.number() } },
    project_slug: { nullable: true, validation: { rule: schema.string().optional() } },
  },
} as const)
