import { model, Schema } from 'mongoose';
import { TAuthSession } from './authSession.interface';

// One row per signed-in device. The refresh token itself is never stored,
// only its SHA-256 hash. Rotation keeps the same row (and session id).
const authSessionSchema = new Schema<TAuthSession>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    deviceId: { type: Schema.Types.ObjectId, ref: 'UserDevice', default: null },
    refreshTokenHash: { type: String, required: true },
    previousRefreshTokenHashes: { type: [String], default: [] },
    rememberMe: { type: Boolean, default: false },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
    lastUsedAt: { type: Date, default: () => new Date() },
  },
  { collection: 'auth_sessions', timestamps: true },
);

authSessionSchema.index({ refreshTokenHash: 1 }, { unique: true });
authSessionSchema.index({ previousRefreshTokenHashes: 1 });
authSessionSchema.index({ userId: 1, revokedAt: 1 });
// Mongo removes a session once it expires.
authSessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const AuthSession = model<TAuthSession>('AuthSession', authSessionSchema);
