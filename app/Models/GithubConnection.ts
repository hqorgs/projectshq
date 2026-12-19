import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

export default defineModel({
  name: 'GithubConnection',
  table: 'github_connections',
  primaryKey: 'id',
  autoIncrement: true,

  traits: {
    useTimestamps: true,
  },

  belongsTo: ['Workspace'],
  hasMany: ['GithubRepo'],

  indexes: [
    { name: 'github_workspace_unique', columns: ['workspace_id'], unique: true },
    { name: 'github_connections_workspace_idx', columns: ['workspace_id'] },
  ],

  attributes: {
    github_user_id: { nullable: true, validation: { rule: schema.string().optional() } },
    user_id: {
      required: true,
      fillable: true,
      validation: { rule: schema.number().min(1) },
    },
    workspace_id: {
      required: true,
      fillable: true,
      validation: { rule: schema.number().min(1) },
    },
    account_login: {
      required: true,
      fillable: true,
      validation: { rule: schema.string().min(1).max(120) },
    },
    account_avatar: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.string().max(500).optional() },
    },
    access_token: {
      required: true,
      fillable: true,
      hidden: true,
      encrypted: true,
      validation: { rule: schema.string().min(1) },
    },
    token_scopes: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.string().max(500).optional() },
    },
    watched_orgs_json: {
      fillable: true,
      default: '[]',
      validation: { rule: schema.string().optional() },
    },
    auto_sync_enabled: {
      fillable: true,
      default: true,
      validation: { rule: schema.boolean().optional() },
    },
    auto_push_enabled: {
      fillable: true,
      default: true,
      validation: { rule: schema.boolean().optional() },
    },
    sync_interval_minutes: {
      fillable: true,
      default: 5,
      validation: { rule: schema.number().min(1).max(1440) },
    },
    sync_prs: {
      fillable: true,
      default: false,
      validation: { rule: schema.boolean().optional() },
    },
    webhook_secret: {
      nullable: true,
      fillable: true,
      hidden: true,
      encrypted: true,
      validation: { rule: schema.string().optional() },
    },
    last_synced_at: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.string().max(64).optional() },
    },
    last_sync_status: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.string().max(40).optional() },
    },
    last_sync_summary: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.string().max(500).optional() },
    },
  },
} as const)
