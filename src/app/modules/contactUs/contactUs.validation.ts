import { z } from 'zod';

const contactUsSchema = z.object({
  body: z.object({
    name: z.string({ required_error: 'Name is required' }).trim().min(1).max(100),
    companyName: z.string().trim().max(100).optional(),
    email: z.string({ required_error: 'Email is required' }).email(),
    phone: z.string({ required_error: 'Phone is required' }).trim().min(3).max(30),
    message: z.string({ required_error: 'Message is required' }).trim().min(1).max(5000),
  }),
});

export const contactUsValidation = {
  contactUsSchema,
};
