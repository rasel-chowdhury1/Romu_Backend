import { z } from 'zod';

const email = z.string({ required_error: 'Email is required' }).trim().toLowerCase().email();

const loginSchema = z.object({
  body: z
    .object({
      email,
      password: z.string({ required_error: 'Password is required' }).min(1).max(128),
      keepSignedIn: z.boolean().optional(),
    })
    .strict(),
});

export const adminAuthValidation = {
  loginSchema,
};
