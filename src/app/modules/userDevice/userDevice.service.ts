import { Types } from 'mongoose';
import { UserDevice } from './userDevice.model';
import { TDeviceInfo } from './userDevice.interface';

// Finds this phone's device row (by the deviceId the app kept, else by push
// token) or creates one. A push token can only belong to one device, so it is
// taken off any other device first (e.g. another account on the same phone).
const upsertDevice = async (userId: Types.ObjectId, info: TDeviceInfo) => {
  let device = null;

  if (info.deviceId && Types.ObjectId.isValid(info.deviceId)) {
    device = await UserDevice.findOne({ _id: info.deviceId, userId });
  }
  if (!device && info.pushToken) {
    device = await UserDevice.findOne({ pushToken: info.pushToken, userId });
  }

  if (info.pushToken) {
    await UserDevice.updateMany(
      { pushToken: info.pushToken, ...(device && { _id: { $ne: device._id } }) },
      { pushToken: null },
    );
  }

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

const clearPushToken = (deviceId: Types.ObjectId) =>
  UserDevice.updateOne({ _id: deviceId }, { pushToken: null });

export const userDeviceService = {
  upsertDevice,
  clearPushToken,
};
