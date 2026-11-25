import { z } from 'zod';
import { Types } from 'mongoose';
import { DEVICE_PLATFORMS } from './userDevice.constants';

export const deviceInfoSchema = z.object({
  deviceId: z
    .string()
    .refine((v) => Types.ObjectId.isValid(v), { message: 'Invalid deviceId' })
    .optional(),
  platform: z.enum(DEVICE_PLATFORMS),
  model: z.string().max(100).optional(),
  osVersion: z.string().max(50).optional(),
  appVersion: z.string().max(50).optional(),
  pushToken: z.string().min(1).max(4096).nullable().optional(),
});
