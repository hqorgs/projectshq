import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

export default defineModel({
  name: 'CardComment',
  table: 'card_comments',
  primaryKey: 'id',
  autoIncrement: true,

  traits: {
    useTimestamps: true,
  },

  belongsTo: ['Card'],

  indexes: [
    { name: 'comment_remote_unique', columns: ['card_id', 'github_comment_id'], unique: true },
    { name: 'card_comments_card_idx', columns: ['card_id'] },
    { name: 'card_comments_github_id_idx', columns: ['github_comment_id'] },
    { name: 'card_comments_card_order_idx', columns: ['card_id', 'id'] },
  ],

  attributes: {
    github_updated_at: { nullable: true, validation: { rule: schema.string().optional() } },
    github_push_id: { nullable: true, validation: { rule: schema.string().optional() } },
    card_id: {
      required: true,
      fillable: true,
      validation: { rule: schema.number().min(1) },
    },
    user_id: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.number().min(1).optional() },
    },
    author_name: {
      required: true,
      fillable: true,
      validation: { rule: schema.string().min(1).max(120) },
    },
    author_avatar: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.string().max(500).optional() },
    },
    body: {
      required: true,
      fillable: true,
      validation: { rule: schema.string().min(1) },
    },
    posted_to_github: {
      fillable: true,
      default: false,
      validation: { rule: schema.boolean().optional() },
    },
    github_comment_id: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.string().max(64).optional() },
    },
    github_url: {
      nullable: true,
      fillable: true,
      validation: { rule: schema.string().max(500).optional() },
    },
  },
} as const)
