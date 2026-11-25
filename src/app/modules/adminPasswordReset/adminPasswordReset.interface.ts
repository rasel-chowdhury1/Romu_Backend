import { Types } from 'mongoose';

export interface TAdminPasswordReset {
  adminId: Types.ObjectId;
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
  createdAt: Date;
}
