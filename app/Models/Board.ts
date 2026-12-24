import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

export default defineModel({
  name: 'Board',
  table: 'boards',
  primaryKey: 'id',
  autoIncrement: true,

  traits: {
    useTimestamps: true,
  },

  belongsTo: ['Workspace'],
  hasMany: ['BoardColumn', 'Card', 'Sprint'],

  indexes: [
    { name: 'board_member_unique', columns: ['workspace_id', 'member_user_id'], unique: true },
    { name: 'boards_workspace_slug_unique', columns: ['workspace_id', 'slug'], unique: true },
    { name: 'boards_github_repo_idx', columns: ['github_repo_full_name'] },
    { name: 'boards_ws_active_pos_idx', columns: ['workspace_id', 'is_archived', 'position', 'id'] },
  ],

  attributes: {
    member_user_id: { nullable: true, validation: { rule: schema.number().optional() } },
    workspace_id: {
      required: true,
      fillable: true,
      validation: { rule: schema.number().min(1) },
    },
    name: {
      required: true,
      fillable: true,
      validation: { rule: schema.string().min(1).max(120) },
      factory: () => 'Product Roadmap',
    },
    slug: {
      required: true,
      fillable: true,
      validation: { rule: schema.string().min(1).max(120) },
      factory: () => 'product-roadmap',
    },
    key_prefix: {
      required: true,
      fillable: true,
      default: 'PHQ',
      validation: { rule: schema.string().min(1).max(12) },
    },
    description: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.string().max(500).optional() },
    },
    icon: {
      fillable: true,
      default: 'i-hugeicons-kanban',
      validation: { rule: schema.string().max(80).optional() },
    },
    color: {
      fillable: true,
      default: '#2563eb',
      validation: { rule: schema.string().max(32).optional() },
    },
    default_view: {
      fillable: true,
      default: 'board',
      validation: { rule: schema.enum(['board', 'list', 'sprints', 'roadmap']) },
    },
    github_repo_full_name: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.string().max(255).optional() },
    },
    next_card_number: {
      fillable: true,
      default: 1,
      validation: { rule: schema.number().min(1) },
    },
    is_archived: {
      fillable: true,
      default: false,
      validation: { rule: schema.boolean().optional() },
    },
    position: {
      fillable: true,
      default: 0,
      validation: { rule: schema.number().min(0) },
    },
  },
} as const)
