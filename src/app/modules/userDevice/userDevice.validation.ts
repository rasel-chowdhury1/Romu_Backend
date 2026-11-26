import { z } from 'zod';
import { Types } from 'mongoose';
import { DEVICE_PLATFORMS } from './userDevice.constants';
import { timezoneSchema } from '../user/user.validation';

const objectId = z.string().refine((v) => Types.ObjectId.isValid(v), { message: 'Invalid deviceId' });
const pushToken = z.string().min(1).max(4096);

export const deviceInfoSchema = z.object({
  deviceId: objectId.optional(),
  platform: z.enum(DEVICE_PLATFORMS),
  model: z.string().max(100).optional(),
  osVersion: z.string().max(50).optional(),
  appVersion: z.string().max(50).optional(),
  pushToken: pushToken.nullable().optional(),
});

const updateDeviceSchema = z.object({
  params: z.object({ deviceId: objectId }),
  body: z
    .object({
      pushToken: pushToken.nullable().optional(), // null = stop pushes to this device
      appVersion: z.string().max(50).optional(),
      osVersion: z.string().max(50).optional(),
      timezone: timezoneSchema.optional(),
    })
    .strict()
    .refine((b) => Object.keys(b).length > 0, { message: 'Nothing to update' }),
});

export const userDeviceValidation = {
  updateDeviceSchema,
};
