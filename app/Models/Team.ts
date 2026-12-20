import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

export default defineModel({
  name: 'Team',
  table: 'teams',
  primaryKey: 'id',
  autoIncrement: true,

  traits: {
    useUuid: true,
    useTimestamps: true,
  },

  attributes: {
    name: { required: true, fillable: true, validation: { rule: schema.string().max(255) } },
    description: { required: false, nullable: true, fillable: true, validation: { rule: schema.string().optional() } },
    member_count: { required: true, fillable: true, default: 0, validation: { rule: schema.number().integer() } },
    status: { required: true, fillable: true, default: 'active', validation: { rule: schema.string().max(50) } },
  },
} as const)
