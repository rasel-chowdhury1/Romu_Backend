import { Types } from 'mongoose';

export interface TAdminSession {
  adminId: Types.ObjectId;
  refreshTokenHash: string;
  keepSignedIn: boolean;
  ip?: string;
  userAgent?: string;
  expiresAt: Date;
  revokedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}
