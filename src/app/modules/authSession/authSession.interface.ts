import { Types } from 'mongoose';

export interface TAuthSession {
  userId: Types.ObjectId;
  deviceId: Types.ObjectId | null;
  refreshTokenHash: string;
  rememberMe: boolean;
  expiresAt: Date;
  revokedAt: Date | null;
  lastUsedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}
