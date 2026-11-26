import { Types } from 'mongoose';

export interface TAdminSession {
  adminId: Types.ObjectId;
  refreshTokenHash: string;
  previousRefreshTokenHashes: string[];
  keepSignedIn: boolean;
  ip?: string;
  userAgent?: string;
  expiresAt: Date;
  revokedAt: Date | null;
  lastUsedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}
