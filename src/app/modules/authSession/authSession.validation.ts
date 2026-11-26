import { z } from 'zod';
import { requiredError } from '../../utils/zodMessages';
import { deviceInfoSchema } from '../userDevice/userDevice.validation';
import { timezoneSchema } from '../user/user.validation';

export { timezoneSchema };

// Fields the app sends with login, signup verify and social sign-in.
export const clientContextShape = {
  device: deviceInfoSchema.optional(),
  rememberMe: z.boolean().optional(),
  timezone: timezoneSchema.optional(),
};

const refreshSchema = z.object({
  body: z.object({
    refreshToken: z.string(requiredError('Refresh token is required!')).min(1),
    timezone: timezoneSchema.optional(),
  }),
});

export const authSessionValidation = {
  refreshSchema,
};
