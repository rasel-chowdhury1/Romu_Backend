import { z } from 'zod';
import { requiredError } from '../../utils/zodMessages';
import { clientContextShape } from '../authSession/authSession.validation';

const otpCode = z
  .string(requiredError('otp is required'))
  .regex(/^\d{6}$/, { message: 'otp must be exactly 6 digits' });

const verifyOtpZodSchema = z.object({
  body: z.object({
    otp: otpCode,
  }),
});

// Signup verify also starts a session, so it takes the client context.
const verifySignupOtpZodSchema = z.object({
  body: z.object({
    otp: otpCode,
    ...clientContextShape,
  }),
});

export const verifyOtpValidations = {
  verifyOtpZodSchema,
  verifySignupOtpZodSchema,
};
