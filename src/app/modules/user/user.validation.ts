import { z } from 'zod';

// Role is not accepted from the client: every signup creates a 'user'.
const userValidationSchema = z.object({
  body: z.object({
    name: z
      .string()
      .min(1, { message: 'Full name is required' })
      .optional(),
    email: z.string().email({ message: 'Invalid email format' }),
    password: z
      .string()
      .min(6, { message: 'Password must be at least 6 characters long' }),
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
};
