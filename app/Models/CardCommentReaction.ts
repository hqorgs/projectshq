import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

export default defineModel({
  name: 'CardCommentReaction',
  table: 'card_comment_reactions',
  primaryKey: 'id',
  autoIncrement: true,
  indexes: [
    { name: 'card_comment_reactions_unique_idx', columns: ['comment_id', 'user_id', 'emoji'], unique: true },
  ],
  attributes: {
    comment_id: { required: true, fillable: true, validation: { rule: schema.number().min(1) } },
    user_id: { required: true, fillable: true, validation: { rule: schema.number().min(1) } },
    emoji: { required: true, fillable: true, validation: { rule: schema.string().max(16) } },
    created_at: { required: true, fillable: true, validation: { rule: schema.string().max(64) } },
  },
} as const)
