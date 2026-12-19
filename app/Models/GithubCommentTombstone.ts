import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

export default defineModel({
  name: 'GithubCommentTombstone',
  table: 'github_comment_tombstones',
  primaryKey: 'id',
  autoIncrement: true,
  traits: { useTimestamps: true },
  indexes: [
    { name: 'deleted_comment_unique', columns: ['card_id', 'github_comment_id'], unique: true },
  ],
  attributes: {
    card_id: { required: true, validation: { rule: schema.number() } },
    github_comment_id: { required: true, validation: { rule: schema.string() } },
  },
} as const)
