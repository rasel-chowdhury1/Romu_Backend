import { model, Schema } from 'mongoose';
import { TAdminPasswordReset } from './adminPasswordReset.interface';
import { ADMIN_RESET_TOKEN_LIFETIME_MS } from './adminPasswordReset.constants';
const CLEANUP_AFTER_EXPIRY_SECONDS = 24 * 60 * 60;

const adminPasswordResetSchema = new Schema<TAdminPasswordReset>(
  {
    adminId: { type: Schema.Types.ObjectId, ref: 'Admin', required: true },
    tokenHash: { type: String, required: true },
    expiresAt: {
      type: Date,
      required: true,
      default: () => new Date(Date.now() + ADMIN_RESET_TOKEN_LIFETIME_MS),
    },
    usedAt: { type: Date, default: null },
  },
  {
    collection: 'admin_password_resets',
    timestamps: { createdAt: true, updatedAt: false },
  },
);

adminPasswordResetSchema.index({ tokenHash: 1 }, { unique: true });
// Per-admin throttle and "only the newest link works"
adminPasswordResetSchema.index({ adminId: 1, createdAt: -1 });
adminPasswordResetSchema.index(
  { expiresAt: 1 },
  { expireAfterSeconds: CLEANUP_AFTER_EXPIRY_SECONDS },
);

export const AdminPasswordReset = model<TAdminPasswordReset>(
  'AdminPasswordReset',
  adminPasswordResetSchema,
);
