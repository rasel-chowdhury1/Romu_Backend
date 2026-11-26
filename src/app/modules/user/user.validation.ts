import { z } from 'zod';
import { LANGUAGES, ONBOARDING_GOALS } from './user.constants';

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

export const languageSchema = z.enum(LANGUAGES);

// SPEC §8: 8+ characters, at least one number and one capital letter.
export const passwordSchema = z
  .string({ required_error: 'Password is required' })
  .min(8, { message: 'Password must be at least 8 characters long' })
  .max(128)
  .regex(/\d/, { message: 'Password must contain a number' })
  .regex(/[A-Z]/, { message: 'Password must contain a capital letter' });

// Role is not accepted from the client: every signup creates a 'user'.
const userValidationSchema = z.object({
  body: z.object({
    name: z
      .string()
      .min(1, { message: 'Full name is required' })
      .max(100)
      .optional(),
    email: z.string().email({ message: 'Invalid email format' }),
    password: passwordSchema,
  }),
});

const onboardingGoalSchema = z.object({
  body: z.object({
    goal: z.enum(ONBOARDING_GOALS),
  }),
});

const deleteAccountSchema = z.object({
  body: z.object({
    confirm: z.literal('DELETE', {
      errorMap: () => ({ message: 'Type DELETE to confirm' }),
    }),
  }),
});

const updateUserStatusSchema = z.object({
  body: z.object({
    status: z.enum(['active', 'blocked']),
  }),
});

export const userValidation = {
  userValidationSchema,
  updateUserStatusSchema,
  onboardingGoalSchema,
  deleteAccountSchema,
};
