import httpStatus from 'http-status';
import { Types } from 'mongoose';
import AppError from '../../error/AppError';
import { User } from '../user/user.model';
import { UserDevice } from './userDevice.model';
import { TDeviceInfo, TUserDevice } from './userDevice.interface';

const DUPLICATE_KEY = 11000;

// A push token can only belong to one device (unique index): take it off any
// other device first, e.g. another account signed in on the same phone.
const releasePushToken = (pushToken: string, keepDeviceId?: Types.ObjectId) =>
  UserDevice.updateMany(
    { pushToken, ...(keepDeviceId && { _id: { $ne: keepDeviceId } }) },
    { pushToken: null },
  );

// Finds this phone's device row (by the deviceId the app kept, else by push
// token) or creates one.
const upsertDevice = async (userId: Types.ObjectId, info: TDeviceInfo) => {
  let device = null;

  if (info.deviceId && Types.ObjectId.isValid(info.deviceId)) {
    device = await UserDevice.findOne({ _id: info.deviceId, userId });
  }
  if (!device && info.pushToken) {
    device = await UserDevice.findOne({ pushToken: info.pushToken, userId });
  }

  if (info.pushToken) await releasePushToken(info.pushToken, device?._id);

  const fields = {
    platform: info.platform,
    model: info.model,
    osVersion: info.osVersion,
    appVersion: info.appVersion,
    lastSeenAt: new Date(),
    // undefined = keep the stored token; null = clear it
    ...(info.pushToken !== undefined && { pushToken: info.pushToken }),
  };

  if (device) {
    device.set(fields);
    return device.save();
  }

  return UserDevice.create({ userId, pushToken: null, ...fields });
};

const toDeviceJson = (d: TUserDevice & { _id: Types.ObjectId }) => ({
  id: d._id.toString(),
  platform: d.platform,
  model: d.model ?? null,
  osVersion: d.osVersion ?? null,
  appVersion: d.appVersion ?? null,
  pushToken: d.pushToken,
  lastSeenAt: d.lastSeenAt,
});

// PATCH /app/devices/:deviceId: the app reports a new push token, app or OS
// version, or timezone. Only the user's own devices.
const updateDevice = async (
  userId: string,
  deviceId: string,
  input: { pushToken?: string | null; appVersion?: string; osVersion?: string; timezone?: string },
) => {
  const device = Types.ObjectId.isValid(deviceId)
    ? await UserDevice.findOne({ _id: deviceId, userId })
    : null;
  if (!device) throw new AppError(httpStatus.NOT_FOUND, 'Device not found');

  if (input.pushToken) await releasePushToken(input.pushToken, device._id);

  device.set({
    ...(input.pushToken !== undefined && { pushToken: input.pushToken }),
    ...(input.appVersion !== undefined && { appVersion: input.appVersion }),
    ...(input.osVersion !== undefined && { osVersion: input.osVersion }),
    lastSeenAt: new Date(),
  });

  try {
    await device.save();
  } catch (err) {
    // Another device claimed the same token between release and save.
    if ((err as { code?: number }).code === DUPLICATE_KEY) {
      throw new AppError(httpStatus.CONFLICT, 'Push token was just registered by another device; retry');
    }
    throw err;
  }

  if (input.timezone) {
    await User.updateOne({ _id: userId }, { timezone: input.timezone });
  }

  return toDeviceJson(device.toObject());
};

const clearPushToken = (deviceId: Types.ObjectId) =>
  UserDevice.updateOne({ _id: deviceId }, { pushToken: null });

export const userDeviceService = {
  upsertDevice,
  updateDevice,
  clearPushToken,
};
