import { z } from 'zod';
import { requiredError } from '../../utils/zodMessages';

const contactUsSchema = z.object({
  body: z.object({
    name: z.string(requiredError('Name is required')).trim().min(1).max(100),
    companyName: z.string().trim().max(100).optional(),
    email: z.string(requiredError('Email is required')).email(),
    phone: z.string(requiredError('Phone is required')).trim().min(3).max(30),
    message: z.string(requiredError('Message is required')).trim().min(1).max(5000),
  }),
});

export const contactUsValidation = {
  contactUsSchema,
};
