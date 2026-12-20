import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

export default defineModel({
  name: 'TeamInvitation',
  table: 'team_invitations',
  primaryKey: 'id',
  autoIncrement: true,
  belongsTo: ['Team'],

  traits: {
    useUuid: true,
    useTimestamps: true,
  },

  indexes: [
    { name: 'team_invitations_token_hash_unique', columns: ['token_hash'], unique: true },
    { name: 'team_invitations_pending_key_unique', columns: ['pending_key'], unique: true },
    { name: 'team_invitations_team_email_status_index', columns: ['team_id', 'email', 'status'] },
  ],

  attributes: {
    team_id: { required: true, fillable: true, validation: { rule: schema.number().integer() } },
    email: { required: true, fillable: true, validation: { rule: schema.string().email().max(255) } },
    role: { required: true, fillable: true, default: 'member', validation: { rule: schema.string().max(50) } },
    token_hash: { required: true, unique: true, fillable: true, validation: { rule: schema.string().max(128) } },
    pending_key: { required: false, nullable: true, unique: true, fillable: true, validation: { rule: schema.string().max(255).optional() } },
    invited_by_user_id: { required: false, nullable: true, fillable: true, validation: { rule: schema.number().integer().optional() } },
    accepted_by_user_id: { required: false, nullable: true, fillable: true, validation: { rule: schema.number().integer().optional() } },
    status: { required: true, fillable: true, default: 'pending', validation: { rule: schema.string().max(50) } },
    delivery_status: { required: false, nullable: true, fillable: true, default: 'queued', validation: { rule: schema.string().max(50).optional() } },
    expires_at: { required: false, nullable: true, fillable: true, validation: { rule: schema.string().optional() } },
    accepted_at: { required: false, nullable: true, fillable: true, validation: { rule: schema.string().optional() } },
    revoked_at: { required: false, nullable: true, fillable: true, validation: { rule: schema.string().optional() } },
  },
} as const)
