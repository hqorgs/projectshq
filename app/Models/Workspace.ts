import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

export default defineModel({
  name: 'Workspace',
  table: 'workspaces',
  primaryKey: 'id',
  autoIncrement: true,

  traits: {
    useTimestamps: true,
  },

  hasMany: ['Board', 'GithubConnection', 'ActivityLog'],

  indexes: [
    { name: 'workspace_team_unique', columns: ['team_id'], unique: true },
    { name: 'workspace_personal_unique', columns: ['owner_id'], unique: true, where: "team_id IS NULL" },
    { name: 'workspaces_owner_idx', columns: ['owner_id'] },
    { name: 'workspaces_team_idx', columns: ['team_id'] },
  ],

  attributes: {
    name: {
      required: true,
      fillable: true,
      validation: { rule: schema.string().min(1).max(120) },
      factory: () => 'HQ Engineering',
    },
    slug: {
      required: true,
      unique: true,
      fillable: true,
      validation: { rule: schema.string().min(1).max(120) },
      factory: () => 'hq-engineering',
    },
    description: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.string().max(500).optional() },
    },
    accent_color: {
      fillable: true,
      default: '#2563eb',
      validation: { rule: schema.string().max(32).optional() },
    },
    owner_id: {
      required: true,
      fillable: true,
      validation: { rule: schema.number().min(1) },
    },
    team_id: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.number().min(1).optional() },
    },
    default_github_orgs_json: {
      nullable: true,
      fillable: true,
      default: '[]',
      validation: { rule: schema.string().optional() },
    },
  },
} as const)
