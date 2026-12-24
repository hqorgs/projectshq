import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

export default defineModel({
  name: 'Card',
  table: 'cards',
  primaryKey: 'id',
  autoIncrement: true,

  traits: {
    useTimestamps: true,
  },

  belongsTo: ['Board', 'Sprint'],
  hasMany: ['CardChecklist', 'CardComment'],

  indexes: [
    { name: 'card_workspace_issue_unique', columns: ['github_workspace_id', 'github_repo_id', 'github_issue_number'], unique: true },
    { name: 'card_board_key_unique', columns: ['board_id', 'card_key'], unique: true, where: "github_issue_number IS NULL" },
    { name: 'card_member_idx', columns: ['assignee_user_id'] },
    { name: 'cards_board_column_pos_idx', columns: ['board_id', 'column_id', 'position'] },
    { name: 'cards_board_sprint_idx', columns: ['board_id', 'sprint_id'] },
    { name: 'cards_key_idx', columns: ['card_key'] },
    { name: 'cards_github_repo_issue_idx', columns: ['github_repo', 'github_issue_number'] },
    { name: 'cards_parent_card_id_idx', columns: ['parent_card_id'], where: 'parent_card_id IS NOT NULL' },
    { name: 'cards_board_active_col_idx', columns: ['board_id', 'is_archived', 'column_id'] },
    { name: 'cards_assignee_active_idx', columns: ['assignee_user_id', 'is_archived'], where: 'assignee_user_id IS NOT NULL' },
    { name: 'cards_sprint_active_idx', columns: ['sprint_id', 'is_archived'], where: 'sprint_id IS NOT NULL' },
    { name: 'cards_github_pr_idx', columns: ['github_pr_number'], where: 'github_pr_number IS NOT NULL' },
  ],

  attributes: {
    github_workspace_id: { nullable: true, validation: { rule: schema.number().optional() } },
    github_repo_id: { nullable: true, validation: { rule: schema.string().optional() } },
    github_assignee: { nullable: true, validation: { rule: schema.string().optional() } },
    assignee_user_id: { nullable: true, validation: { rule: schema.number().optional() } },
    revision: { default: 1, validation: { rule: schema.number() } },
    github_push_id: { nullable: true, validation: { rule: schema.string().optional() } },
    github_push_started_at: { nullable: true, validation: { rule: schema.string().optional() } },
    board_id: {
      required: true,
      fillable: true,
      validation: { rule: schema.number().min(1) },
    },
    column_id: {
      required: true,
      fillable: true,
      validation: { rule: schema.number().min(1) },
    },
    sprint_id: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.number().min(1).optional() },
    },
    card_key: {
      required: true,
      fillable: true,
      validation: { rule: schema.string().min(1).max(32) },
    },
    title: {
      required: true,
      fillable: true,
      validation: { rule: schema.string().min(1).max(255) },
    },
    description: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.string().optional() },
    },
    priority: {
      fillable: true,
      default: 'medium',
      validation: { rule: schema.enum(['urgent', 'high', 'medium', 'low']) },
    },
    card_type: {
      fillable: true,
      default: 'task',
      validation: { rule: schema.enum(['task', 'bug', 'feature', 'epic', 'issue']) },
    },
    position: {
      fillable: true,
      default: 0,
      validation: { rule: schema.number().min(0) },
    },
    story_points: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.number().min(0).optional() },
    },
    due_date: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.string().max(40).optional() },
    },
    assignee_name: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.string().max(120).optional() },
    },
    assignee_avatar: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.string().max(500).optional() },
    },
    labels_json: {
      fillable: true,
      default: '[]',
      validation: { rule: schema.string().optional() },
    },
    cover_color: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.string().max(32).optional() },
    },
    is_archived: {
      fillable: true,
      default: false,
      validation: { rule: schema.boolean().optional() },
    },
    github_repo: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.string().max(255).optional() },
    },
    github_issue_number: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.number().min(1).optional() },
    },
    github_issue_id: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.string().max(64).optional() },
    },
    github_url: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.string().max(500).optional() },
    },
    github_state: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.string().max(24).optional() },
    },
    github_is_pr: {
      fillable: true,
      default: false,
      validation: { rule: schema.boolean().optional() },
    },
    github_sync_status: {
      fillable: true,
      default: 'local',
      validation: { rule: schema.enum(['local', 'synced', 'pending_push', 'error']) },
    },
    github_sync_error: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.string().max(500).optional() },
    },
    github_updated_at: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.string().max(64).optional() },
    },
    github_synced_at: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.string().max(64).optional() },
    },
    completed_at: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.string().max(64).optional() },
    },
    parent_card_id: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.number().min(1).optional() },
    },
    github_pr_number: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.number().min(1).optional() },
    },
    github_pr_url: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.string().max(500).optional() },
    },
    github_pr_state: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.string().max(32).optional() },
    },
    github_branch: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.string().max(255).optional() },
    },
    snoozed_until: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.string().max(64).optional() },
    },
    github_pr_review_state: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.string().max(40).optional() },
    },
    github_ci_status: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.string().max(40).optional() },
    },
    github_ci_url: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.string().max(500).optional() },
    },
  },
} as const)
