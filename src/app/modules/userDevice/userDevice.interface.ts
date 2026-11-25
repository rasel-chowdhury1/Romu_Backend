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

// Device info sent by the app. `deviceId` is the id returned by a previous
// login on this phone (SPEC has no install id, so the app keeps ours).
export interface TDeviceInfo {
  deviceId?: string;
  platform: DevicePlatform;
  model?: string;
  osVersion?: string;
  appVersion?: string;
  pushToken?: string | null;
}
