import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

export default defineModel({
  name: 'TeamMember',
  table: 'team_members',
  primaryKey: 'id',
  autoIncrement: true,
  belongsTo: ['Team', 'User'],

  traits: {
    useUuid: true,
    useTimestamps: true,
  },

  indexes: [
    { name: 'team_members_team_user_unique', columns: ['team_id', 'user_id'], unique: true },
    { name: 'team_members_user_status_index', columns: ['user_id', 'status'] },
  ],

  attributes: {
    team_id: { required: true, fillable: true, validation: { rule: schema.number().integer() } },
    user_id: { required: true, fillable: true, validation: { rule: schema.number().integer() } },
    role: { required: true, fillable: true, default: 'member', validation: { rule: schema.string().max(50) } },
    status: { required: true, fillable: true, default: 'active', validation: { rule: schema.string().max(50) } },
  },
} as const)
