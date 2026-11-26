import { z } from 'zod';
import { requiredError } from '../../utils/zodMessages';
import { clientContextShape } from '../authSession/authSession.validation';
import { passwordSchema } from '../user/user.validation';
import { SOCIAL_PROVIDERS } from '../user/user.constants';

const loginZodValidationSchema = z.object({
  body: z.object({
    email: z.string(requiredError('Email is required!')),
    password: z.string(requiredError('Password is required!')),
    ...clientContextShape,
  }),
});

const socialSignInSchema = z.object({
  body: z.object({
    provider: z.enum(SOCIAL_PROVIDERS),
    idToken: z.string(requiredError('idToken is required!')).min(1),
    // Apple sends the name to the app only on the first sign-in.
    name: z.string().max(100).optional(),
    // Apple: the raw nonce the app generated for this sign-in
    nonce: z.string().min(16).max(256).optional(),
    ...clientContextShape,
  }),
});

const forgetPasswordValidationSchemaByEmail = z.object({
  body: z.object({
    email: z.string(requiredError('Email is required!')),
  }),
});

const forgetPasswordValidationSchemaByNumber = z.object({
  body: z.object({
    phoneNumber: z.string(requiredError('phoneNumber is required!')),
  }),
});

const otpMatchValidationSchema = z.object({
  body: z.object({
    otp: z.string(requiredError('Otp is required!')),
  }),
});
const resetPasswordValidationSchema = z.object({
  body: z.object({
    newPassword: passwordSchema,
    confirmPassword: z.string(requiredError('New Password is required!')),
  }),
});

export const authValidation = {
  loginZodValidationSchema,
  socialSignInSchema,
  forgetPasswordValidationSchemaByEmail,
  forgetPasswordValidationSchemaByNumber,
  otpMatchValidationSchema,
  resetPasswordValidationSchema,
};
