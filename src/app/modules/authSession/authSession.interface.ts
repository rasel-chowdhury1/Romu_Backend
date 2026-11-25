import { Types } from 'mongoose';
import { TDeviceInfo } from '../userDevice/userDevice.interface';

export interface TAuthSession {
  userId: Types.ObjectId;
  deviceId: Types.ObjectId | null;
  refreshTokenHash: string;
  // Rotated-out hashes, newest last, for reuse (theft) detection.
  previousRefreshTokenHashes: string[];
  rememberMe: boolean;
  expiresAt: Date;
  revokedAt: Date | null;
  lastUsedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

// What the app sends with login, signup verify and social sign-in.
export interface TClientContext {
  device?: TDeviceInfo;
  rememberMe?: boolean;
  timezone?: string;
}

export interface TSessionTokens {
  accessToken: string;
  refreshToken: string;
  sessionId: string;
  deviceId: string | null;
}
