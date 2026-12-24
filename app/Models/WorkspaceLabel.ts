import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

export default defineModel({
  name: 'WorkspaceLabel',
  table: 'workspace_labels',
  primaryKey: 'id',
  autoIncrement: true,
  traits: { useTimestamps: true },
  attributes: {
    workspace_id: { required: true, fillable: true, validation: { rule: schema.number().min(1) } },
    name: { required: true, fillable: true, validation: { rule: schema.string().max(80) } },
    color: { fillable: true, default: '#5e6ad2', validation: { rule: schema.string().max(32).optional() } },
    description: { nullable: true, fillable: true, validation: { rule: schema.string().max(200).optional() } },
  },
} as const)
