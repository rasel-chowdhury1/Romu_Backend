import { z } from 'zod';
import { clientContextShape } from '../authSession/authSession.validation';
import { passwordSchema } from '../user/user.validation';
import { SOCIAL_PROVIDERS } from '../user/user.constants';

const loginZodValidationSchema = z.object({
  body: z.object({
    email: z.string({
      required_error: 'Email is required!',
    }),
    password: z.string({
      required_error: 'Password is required!',
    }),
    ...clientContextShape,
  }),
});

const socialSignInSchema = z.object({
  body: z.object({
    provider: z.enum(SOCIAL_PROVIDERS),
    idToken: z.string({ required_error: 'idToken is required!' }).min(1),
    // Apple sends the name to the app only on the first sign-in.
    name: z.string().max(100).optional(),
    // Apple: the raw nonce the app generated for this sign-in
    nonce: z.string().min(16).max(256).optional(),
    ...clientContextShape,
  }),
});

const changePasswordValidationSchema = z.object({
  body: z.object({
    oldPassword: z.string({ required_error: 'Old password is required!' }),
    newPassword: passwordSchema,
  }),
});

const forgetPasswordValidationSchemaByEmail = z.object({
  body: z.object({
    email: z.string({
      required_error: 'Email is required!',
    }),
  }),
});

const forgetPasswordValidationSchemaByNumber = z.object({
  body: z.object({
    phoneNumber: z.string({
      required_error: 'phoneNumber is required!',
    }),
  }),
});

const otpMatchValidationSchema = z.object({
  body: z.object({
    otp: z.string({
      required_error: 'Otp is required!',
    }),
  }),
});
const resetPasswordValidationSchema = z.object({
  body: z.object({
    newPassword: passwordSchema,
    confirmPassword: z.string({
      required_error: 'New Password is required!',
    }),
  }),
});

export const authValidation = {
  loginZodValidationSchema,
  socialSignInSchema,
  changePasswordValidationSchema,
  forgetPasswordValidationSchemaByEmail,
  forgetPasswordValidationSchemaByNumber,
  otpMatchValidationSchema,
  resetPasswordValidationSchema,
};
