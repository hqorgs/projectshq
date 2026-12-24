import { defineModel } from '@stacksjs/orm'
import { schema } from '@stacksjs/validation'

export default defineModel({
  name: 'User',
  table: 'users',
  primaryKey: 'id',
  autoIncrement: true,

  traits: {
    useUuid: true,
    useTimestamps: true,
  },

  indexes: [
    { name: 'users_email_unique', columns: ['email'], unique: true },
    { name: 'users_github_login_idx', columns: ['github_login'] },
  ],

  attributes: {
    name: { required: true, fillable: true, validation: { rule: schema.string().max(255) } },
    email: { required: true, unique: true, fillable: true, validation: { rule: schema.string().email().max(255) } },
    password: { required: true, hidden: true, fillable: true, validation: { rule: schema.string().max(255) } },
    avatar: { required: false, nullable: true, fillable: true, validation: { rule: schema.string().max(500).optional() } },
    email_verified_at: { required: false, nullable: true, fillable: true, validation: { rule: schema.string().optional() } },
    remember_token: { required: false, nullable: true, hidden: true, fillable: true, validation: { rule: schema.string().max(100).optional() } },
    password_changed_at: { required: false, nullable: true, fillable: true, validation: { rule: schema.string().optional() } },
    last_login_at: { required: false, nullable: true, fillable: true, validation: { rule: schema.string().optional() } },
    disabled_at: { required: false, nullable: true, fillable: true, validation: { rule: schema.string().optional() } },
    two_factor_secret: { required: false, nullable: true, hidden: true, fillable: true, validation: { rule: schema.string().optional() } },
    two_factor_enabled: { required: false, fillable: true, default: false, validation: { rule: schema.boolean() } },
    two_factor_last_used_step: { required: false, nullable: true, fillable: true, validation: { rule: schema.number().integer().optional() } },
    github_login: { required: false, nullable: true, fillable: true, validation: { rule: schema.string().max(80).optional() } },
  },
} as const)
