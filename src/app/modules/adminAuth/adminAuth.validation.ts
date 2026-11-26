import { z } from 'zod';
import { requiredError } from '../../utils/zodMessages';

export const adminEmailSchema = z
  .string(requiredError('Email is required'))
  .trim()
  .toLowerCase()
  .email();
const email = adminEmailSchema;

// Studio password rule (design: "At least 8 characters").
export const adminPasswordSchema = z
  .string(requiredError('Password is required'))
  .min(8, { message: 'Password must be at least 8 characters long' })
  .max(128);

const loginSchema = z.object({
  body: z
    .object({
      email,
      password: z.string(requiredError('Password is required')).min(1).max(128),
      keepSignedIn: z.boolean().optional(),
    })
    .strict(),
});

const forgotPasswordSchema = z.object({
  body: z.object({ email }).strict(),
});

const resetPasswordSchema = z.object({
  body: z
    .object({
      token: z.string(requiredError('Reset token is required')).min(20).max(200),
      password: adminPasswordSchema,
    })
    .strict(),
});

export const adminAuthValidation = {
  loginSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
};
