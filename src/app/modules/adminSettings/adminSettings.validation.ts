import { z } from 'zod';
import { requiredError } from '../../utils/zodMessages';
import { adminEmailSchema, adminPasswordSchema } from '../adminAuth/adminAuth.validation';

const updateProfileSchema = z.object({
  body: z
    .object({
      name: z.string().trim().min(1, { message: 'Name is required' }).max(100).optional(),
      email: adminEmailSchema.optional(),
      currentPassword: z.string().max(128).optional(),
    })
    .strict()
    .refine((b) => b.name !== undefined || b.email !== undefined, {
      message: 'Nothing to update',
    }),
});

const changePasswordSchema = z.object({
  body: z
    .object({
      currentPassword: z.string(requiredError('Current password is required')).min(1).max(128),
      newPassword: adminPasswordSchema,
    })
    .strict(),
});

export const adminSettingsValidation = {
  updateProfileSchema,
  changePasswordSchema,
};
