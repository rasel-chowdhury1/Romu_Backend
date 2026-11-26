import { z } from 'zod';
import { requiredError } from '../../utils/zodMessages';
import { languageSchema, passwordSchema } from '../user/user.validation';
import { TIME_OF_DAY_REGEX } from '../user/user.constants';

const updateProfileSchema = z.object({
  body: z.object({
    name: z.string().trim().min(1, { message: 'Name is required' }).max(100),
  }),
});

const emailChangeSchema = z.object({
  body: z.object({ email: z.string().email({ message: 'Invalid email format' }) }),
});

const emailVerifySchema = z.object({
  body: z.object({ otp: z.string().regex(/^\d{6}$/, { message: 'otp must be exactly 6 digits' }) }),
});

const changePasswordSchema = z.object({
  body: z.object({
    oldPassword: z.string(requiredError('Current password is required')),
    newPassword: passwordSchema,
  }),
});

const languageUpdateSchema = z.object({
  body: z.object({ language: languageSchema }),
});

const notificationPreferencesSchema = z.object({
  body: z
    .object({
      dailyReminder: z.boolean(),
      reminderTime: z.string().regex(TIME_OF_DAY_REGEX, { message: "reminderTime must be 'HH:mm' (24h)" }),
      // Bitmask Mon=1 … Sun=64
      reminderDays: z.number().int().min(0).max(127),
      streakReminders: z.boolean(),
      newSessions: z.boolean(),
      weeklyRecap: z.boolean(),
      billing: z.boolean(),
      productNews: z.boolean(),
    })
    .partial()
    .strict()
    .refine((b) => Object.keys(b).length > 0, { message: 'Nothing to update' }),
});

export const profileValidation = {
  updateProfileSchema,
  emailChangeSchema,
  emailVerifySchema,
  changePasswordSchema,
  languageUpdateSchema,
  notificationPreferencesSchema,
};
