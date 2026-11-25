import { Types } from 'mongoose';
import { VerificationPurpose } from './verificationCode.constants';

export interface TVerificationCode {
  userId: Types.ObjectId;
  purpose: VerificationPurpose;
  targetEmail?: string;
  codeHash: string;
  attempts: number;
  expiresAt: Date;
  consumedAt: Date | null;
  sentAt: Date;
  createdAt: Date;
}
