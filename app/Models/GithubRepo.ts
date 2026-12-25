import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

export default defineModel({
  name: 'GithubRepo',
  table: 'github_repos',
  primaryKey: 'id',
  autoIncrement: true,

  traits: {
    useTimestamps: true,
  },

  belongsTo: ['Board'],

  indexes: [
    { name: 'repo_external_unique', columns: ['connection_id', 'github_repo_id'], unique: true },
    { name: 'github_repos_conn_fullname_unique', columns: ['connection_id', 'full_name'], unique: true },
    { name: 'github_repos_sync_idx', columns: ['sync_enabled'] },
  ],

  attributes: {
    comments_pending: { default: 0, validation: { rule: schema.number() } },
    // Everything on GitHub up to these moments is saved here, so a sync reads only what came after.
    issues_since: { nullable: true, validation: { rule: schema.string().max(64).optional() } },
    comments_since: { nullable: true, validation: { rule: schema.string().max(64).optional() } },
    sync_lock: { nullable: true, validation: { rule: schema.string().optional() } },
    sync_lock_at: { nullable: true, validation: { rule: schema.string().optional() } },
    connection_id: {
      required: true,
      fillable: true,
      validation: { rule: schema.number().min(1) },
    },
    board_id: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.number().min(1).optional() },
    },
    github_repo_id: {
      required: true,
      fillable: true,
      validation: { rule: schema.string().min(1).max(64) },
    },
    full_name: {
      required: true,
      fillable: true,
      validation: { rule: schema.string().min(1).max(255) },
    },
    owner: {
      required: true,
      fillable: true,
      validation: { rule: schema.string().min(1).max(120) },
    },
    name: {
      required: true,
      fillable: true,
      validation: { rule: schema.string().min(1).max(160) },
    },
    description: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.string().max(500).optional() },
    },
    html_url: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.string().max(500).optional() },
    },
    is_private: {
      fillable: true,
      default: false,
      validation: { rule: schema.boolean().optional() },
    },
    is_archived: {
      fillable: true,
      default: false,
      validation: { rule: schema.boolean().optional() },
    },
    default_branch: {
      fillable: true,
      default: 'main',
      validation: { rule: schema.string().max(120).optional() },
    },
    open_issues_count: {
      fillable: true,
      default: 0,
      validation: { rule: schema.number().min(0) },
    },
    sync_enabled: {
      fillable: true,
      default: false,
      validation: { rule: schema.boolean().optional() },
    },
    auto_create_board: {
      fillable: true,
      default: false,
      validation: { rule: schema.boolean().optional() },
    },
    etag: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.string().max(255).optional() },
    },
    last_synced_at: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.string().max(64).optional() },
    },
  },
} as const)
