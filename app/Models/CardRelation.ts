import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

export default defineModel({
  name: 'CardRelation',
  table: 'card_relations',
  primaryKey: 'id',
  autoIncrement: true,
  indexes: [
    { name: 'card_relations_unique_idx', columns: ['source_card_id', 'target_card_id', 'relation_type'], unique: true },
    { name: 'card_relations_target_idx', columns: ['target_card_id'] },
  ],
  attributes: {
    source_card_id: { required: true, fillable: true, validation: { rule: schema.number().min(1) } },
    target_card_id: { required: true, fillable: true, validation: { rule: schema.number().min(1) } },
    relation_type: { required: true, fillable: true, validation: { rule: schema.enum(['blocks', 'relates_to', 'duplicate_of']) } },
    created_by: { nullable: true, fillable: true, validation: { rule: schema.number().min(1).optional() } },
    created_at: { required: true, fillable: true, validation: { rule: schema.string().max(64) } },
  },
} as const)
