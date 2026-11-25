import { Types } from 'mongoose';
import { DevicePlatform } from './userDevice.constants';

export interface TUserDevice {
  userId: Types.ObjectId;
  platform: DevicePlatform;
  model?: string;
  osVersion?: string;
  appVersion?: string;
  pushToken: string | null;
  lastSeenAt: Date;
  createdAt: Date;
  updatedAt: Date;
}
