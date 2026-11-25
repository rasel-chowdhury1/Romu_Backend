import { model, Schema } from 'mongoose';
import { TAdminPasswordReset } from './adminPasswordReset.interface';

const RESET_TOKEN_LIFETIME_MS = 30 * 60 * 1000;
const CLEANUP_AFTER_EXPIRY_SECONDS = 24 * 60 * 60;

const adminPasswordResetSchema = new Schema<TAdminPasswordReset>(
  {
    adminId: { type: Schema.Types.ObjectId, ref: 'Admin', required: true },
    tokenHash: { type: String, required: true },
    expiresAt: {
      type: Date,
      required: true,
      default: () => new Date(Date.now() + RESET_TOKEN_LIFETIME_MS),
    },
    usedAt: { type: Date, default: null },
  },
  {
    collection: 'admin_password_resets',
    timestamps: { createdAt: true, updatedAt: false },
  },
);

adminPasswordResetSchema.index({ tokenHash: 1 }, { unique: true });
adminPasswordResetSchema.index(
  { expiresAt: 1 },
  { expireAfterSeconds: CLEANUP_AFTER_EXPIRY_SECONDS },
);

export const AdminPasswordReset = model<TAdminPasswordReset>(
  'AdminPasswordReset',
  adminPasswordResetSchema,
);
