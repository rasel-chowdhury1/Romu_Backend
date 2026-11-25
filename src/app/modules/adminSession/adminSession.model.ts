import { model, Schema } from 'mongoose';
import { TAdminSession } from './adminSession.interface';

const adminSessionSchema = new Schema<TAdminSession>(
  {
    adminId: { type: Schema.Types.ObjectId, ref: 'Admin', required: true },
    refreshTokenHash: { type: String, required: true },
    // "Keep me signed in" = longer expiry
    keepSignedIn: { type: Boolean, default: false },
    ip: { type: String },
    userAgent: { type: String },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
  },
  { collection: 'admin_sessions', timestamps: true },
);

adminSessionSchema.index({ refreshTokenHash: 1 }, { unique: true });
adminSessionSchema.index({ adminId: 1, revokedAt: 1 });

export const AdminSession = model<TAdminSession>('AdminSession', adminSessionSchema);
