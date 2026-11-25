import { model, Schema } from 'mongoose';
import { TUserDevice } from './userDevice.interface';
import { DEVICE_PLATFORMS } from './userDevice.constants';

const userDeviceSchema = new Schema<TUserDevice>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    platform: { type: String, enum: DEVICE_PLATFORMS, required: true },
    model: { type: String, trim: true },
    osVersion: { type: String, trim: true },
    appVersion: { type: String, trim: true },
    // APNs / FCM token
    pushToken: { type: String, default: null },
    lastSeenAt: { type: Date, default: () => new Date() },
  },
  { collection: 'user_devices', timestamps: true },
);

userDeviceSchema.index({ userId: 1 });
// Unique when set; many devices may have no token.
userDeviceSchema.index(
  { pushToken: 1 },
  { unique: true, partialFilterExpression: { pushToken: { $type: 'string' } } },
);

export const UserDevice = model<TUserDevice>('UserDevice', userDeviceSchema);
