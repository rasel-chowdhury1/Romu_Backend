import { z } from 'zod';
import { deviceInfoSchema } from '../userDevice/userDevice.validation';

const isIanaTimezone = (tz: string) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

export const timezoneSchema = z
  .string()
  .max(64)
  .refine(isIanaTimezone, { message: 'Invalid IANA timezone, e.g. Europe/Vilnius' });

// Fields the app sends with login, signup verify and social sign-in.
export const clientContextShape = {
  device: deviceInfoSchema.optional(),
  rememberMe: z.boolean().optional(),
  timezone: timezoneSchema.optional(),
};

const refreshSchema = z.object({
  body: z.object({
    refreshToken: z.string({ required_error: 'Refresh token is required!' }).min(1),
    timezone: timezoneSchema.optional(),
  }),
});

export const authSessionValidation = {
  refreshSchema,
};
