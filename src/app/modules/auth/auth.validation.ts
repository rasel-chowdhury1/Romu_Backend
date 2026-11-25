import { z } from 'zod';
import { clientContextShape } from '../authSession/authSession.validation';
import { passwordSchema } from '../user/user.validation';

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
  changePasswordValidationSchema,
  forgetPasswordValidationSchemaByEmail,
  forgetPasswordValidationSchemaByNumber,
  otpMatchValidationSchema,
  resetPasswordValidationSchema,
};
