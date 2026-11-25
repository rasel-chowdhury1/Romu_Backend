import { clearTestDb, connectTestDb, disconnectTestDb } from '../helpers/db';
import { syncAllIndexes } from '../helpers/models';

// No real email: capture the codes that would have been sent.
jest.mock('../../src/app/utils/eamilNotifiacation', () => ({
  otpSendEmail: jest.fn().mockResolvedValue(undefined),
  sendWelcomeEmail: jest.fn().mockResolvedValue(undefined),
}));

import { otpSendEmail } from '../../src/app/utils/eamilNotifiacation';
import { userService } from '../../src/app/modules/user/user.service';
import { authServices } from '../../src/app/modules/auth/auth.service';
import { User } from '../../src/app/modules/user/user.model';
import { VerificationCode } from '../../src/app/modules/verificationCode/verificationCode.model';

const sentCodes = otpSendEmail as jest.Mock;
const flushNextTick = () => new Promise((r) => setImmediate(r));
const lastCode = async () => {
  await flushNextTick();
  return sentCodes.mock.calls.at(-1)![0].otp as string;
};
// Each new code needs the resend cooldown to have passed.
const skipCooldown = () =>
  VerificationCode.updateMany({}, { sentAt: new Date(Date.now() - 60_000) });

const email = 'natasha@example.com';

beforeAll(async () => {
  await connectTestDb();
  await syncAllIndexes();
});
afterEach(async () => {
  await clearTestDb();
  sentCodes.mockClear();
});
afterAll(disconnectTestDb);

describe('signup and email verification', () => {
  it('creates an unverified user, refuses login, then verifies with the emailed 6-digit code', async () => {
    const token = await userService.createUserToken({ name: 'Natasha', email, password: 'secret1' });
    const code = await lastCode();
    expect(code).toMatch(/^\d{6}$/);

    const pending = await User.findOne({ email });
    expect(pending!.emailVerifiedAt).toBeNull();

    // Plain code never stored
    const stored = await VerificationCode.findOne({ userId: pending!._id });
    expect(stored!.codeHash).not.toBe(code);

    await expect(authServices.login({ email, password: 'secret1' })).rejects.toThrow(
      /verify your email/,
    );

    await userService.otpVerifyAndCreateUser({ token, otp: code });

    expect((await User.findOne({ email }))!.emailVerifiedAt).toBeInstanceOf(Date);
    await expect(authServices.login({ email, password: 'secret1' })).resolves.toHaveProperty(
      'accessToken',
    );
  });

  it('signing up again while unverified updates name and password instead of failing', async () => {
    await userService.createUserToken({ name: 'Old', email, password: 'oldpass1' });
    await skipCooldown();
    const token = await userService.createUserToken({ name: 'New', email, password: 'newpass1' });
    await userService.otpVerifyAndCreateUser({ token, otp: await lastCode() });

    expect(await User.countDocuments({ email })).toBe(1);
    expect((await User.findOne({ email }))!.name).toBe('New');
    await expect(authServices.login({ email, password: 'newpass1' })).resolves.toBeDefined();
  });

  it('still rejects signup for an already verified email', async () => {
    const token = await userService.createUserToken({ email, password: 'secret1' });
    await userService.otpVerifyAndCreateUser({ token, otp: await lastCode() });

    await expect(userService.createUserToken({ email, password: 'other12' })).rejects.toThrow(
      /already exist/,
    );
  });

  it('enforces the 20 s resend cooldown', async () => {
    await userService.createUserToken({ email, password: 'secret1' });
    await expect(userService.createUserToken({ email, password: 'secret1' })).rejects.toThrow(
      /wait 20 seconds/,
    );
  });

  it('locks a code after 5 attempts, even if the 6th guess is right', async () => {
    const token = await userService.createUserToken({ email, password: 'secret1' });
    const code = await lastCode();
    const wrong = code === '000000' ? '111111' : '000000';

    for (let i = 0; i < 5; i++) {
      await expect(userService.otpVerifyAndCreateUser({ token, otp: wrong })).rejects.toThrow(
        /did not match/,
      );
    }
    await expect(userService.otpVerifyAndCreateUser({ token, otp: code })).rejects.toThrow(
      /Too many attempts/,
    );
  });
});

describe('password reset', () => {
  const verifiedUser = async () => {
    const token = await userService.createUserToken({ email, password: 'secret1' });
    await userService.otpVerifyAndCreateUser({ token, otp: await lastCode() });
    await skipCooldown();
  };

  it('resets once with a verified code; the reset token cannot be reused', async () => {
    await verifiedUser();

    const { forgetToken } = await authServices.forgotPasswordByEmail(email);
    const { forgetOtpMatchToken } = await authServices.forgotPasswordOtpMatch({
      token: forgetToken,
      otp: await lastCode(),
    });

    const reset = { token: forgetOtpMatchToken, newPassword: 'brandNew1', confirmPassword: 'brandNew1' };
    await authServices.resetPassword(reset);
    await expect(authServices.login({ email, password: 'brandNew1' })).resolves.toBeDefined();

    await expect(authServices.resetPassword(reset)).rejects.toThrow(/OTP not verified/);
  });

  it('rejects the pre-OTP token at the reset step', async () => {
    await verifiedUser();
    const { forgetToken } = await authServices.forgotPasswordByEmail(email);

    await expect(
      authServices.resetPassword({ token: forgetToken, newPassword: 'x1234567', confirmPassword: 'x1234567' }),
    ).rejects.toThrow(/not authorised/);
  });
});
