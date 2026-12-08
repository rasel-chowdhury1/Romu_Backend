import request from 'supertest';
import bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';
import { clearTestDb, connectTestDb, disconnectTestDb } from '../helpers/db';
import { syncAllIndexes } from '../helpers/models';

// No real email: capture the codes that would have been sent.
jest.mock('../../src/app/utils/eamilNotifiacation', () => ({
  otpSendEmail: jest.fn().mockResolvedValue(undefined),
  sendWelcomeEmail: jest.fn().mockResolvedValue(undefined),
}));

import app from '../../src/app';
import { otpSendEmail } from '../../src/app/utils/eamilNotifiacation';
import { User } from '../../src/app/modules/user/user.model';
import { VerificationCode } from '../../src/app/modules/verificationCode/verificationCode.model';
import { TOKEN_PURPOSE } from '../../src/app/utils/tokenManage';
import { createVerifiedUser, PASSWORD } from '../helpers/users';

// User forgot-password flow over HTTP: send code → (resend) → match → reset.
// Rate limits for these routes are in rateLimits.test.ts.

const api = '/api/v1';
const email = 'natasha@example.com';
const NEW_PASSWORD = 'BrandNew123';

const sentCodes = otpSendEmail as jest.Mock;
const flushNextTick = () => new Promise((r) => setImmediate(r));
const lastCode = async () => {
  await flushNextTick();
  return sentCodes.mock.calls.at(-1)![0].otp as string;
};
const otherThan = (code: string) => (code === '000000' ? '111111' : '000000');
// Each new code needs the 20 s resend cooldown to have passed.
const skipCooldown = () => VerificationCode.updateMany({}, { sentAt: new Date(Date.now() - 60_000) });

const sendCode = (to = email) => request(app).post(`${api}/auth/forgot-password-otpByEmail`).send({ email: to });
const resend = (token: string) =>
  request(app).patch(`${api}/otp/resend-otp`).set('Authorization', `Bearer ${token}`);
const match = (token: string, otp: string) =>
  request(app).patch(`${api}/auth/forgot-password-otp-match`).set('Authorization', `Bearer ${token}`).send({ otp });
const reset = (token: string, newPassword = NEW_PASSWORD, confirmPassword = newPassword) =>
  request(app)
    .patch(`${api}/auth/forgot-password-reset`)
    .set('Authorization', `Bearer ${token}`)
    .send({ newPassword, confirmPassword });
const login = (password: string) => request(app).post(`${api}/auth/login`).send({ email, password });

// Steps 1 + 2: returns both step tokens and the code that was used.
const verifiedResetToken = async () => {
  const sent = await sendCode();
  expect(sent.status).toBe(200);
  const forgetToken = sent.body.data.forgetToken as string;
  const code = await lastCode();
  const matched = await match(forgetToken, code);
  expect(matched.status).toBe(200);
  return { forgetToken, code, resetToken: matched.body.data.forgetOtpMatchToken as string };
};

beforeAll(async () => {
  await connectTestDb();
  await syncAllIndexes();
});
beforeEach(() => createVerifiedUser(email));
afterEach(async () => {
  await clearTestDb();
  sentCodes.mockClear();
});
afterAll(disconnectTestDb);

describe('step 1: POST /auth/forgot-password-otpByEmail', () => {
  it('emails a 6-digit code and returns a reset-otp token; only the hash is stored', async () => {
    const res = await sendCode();

    expect(res.status).toBe(200);
    expect(res.body.message).toBe('An OTP sent to your email!');
    expect(jwt.decode(res.body.data.forgetToken)).toMatchObject({ purpose: TOKEN_PURPOSE.RESET_OTP });

    const code = await lastCode();
    expect(code).toMatch(/^\d{6}$/);
    expect(sentCodes.mock.calls.at(-1)![0].sentTo).toBe(email);

    const stored = await VerificationCode.findOne({ purpose: 'password_reset' });
    expect(stored!.codeHash).not.toBe(code);
    expect(await bcrypt.compare(code, stored!.codeHash)).toBe(true);
  });

  it('is case-insensitive on the email', async () => {
    expect((await sendCode('  Natasha@Example.com ')).status).toBe(200);
  });

  it('400 User not found for an unknown, unverified or blocked account (no email sent)', async () => {
    expect((await sendCode('nobody@example.com')).body.message).toBe('User not found');

    await User.create({ email: 'pending@example.com', password: PASSWORD });
    expect((await sendCode('pending@example.com')).status).toBe(400);

    await User.updateOne({ email }, { status: 'blocked' });
    expect((await sendCode()).status).toBe(400);

    await flushNextTick();
    expect(sentCodes).not.toHaveBeenCalled();
  });

  it('enforces the 20 s cooldown between codes', async () => {
    expect((await sendCode()).status).toBe(200);
    const again = await sendCode();
    expect(again.status).toBe(429);
    expect(again.body.message).toMatch(/wait 20 seconds/);
  });

  it('the legacy /forgot-password-otpByNumber route is gone', async () => {
    const res = await request(app)
      .post(`${api}/auth/forgot-password-otpByNumber`)
      .send({ phoneNumber: '+37060000000', email });
    expect(res.status).toBe(404);
  });
});

describe('resend: PATCH /otp/resend-otp with the forgetToken', () => {
  it('sends a new code; only the newest code is accepted', async () => {
    const forgetToken = (await sendCode()).body.data.forgetToken;
    const first = await lastCode();

    // Too soon: the cooldown applies to resends too.
    expect((await resend(forgetToken)).status).toBe(429);

    await skipCooldown();
    const res = await resend(forgetToken);
    expect(res.status).toBe(200);
    const second = await lastCode();
    expect(sentCodes).toHaveBeenCalledTimes(2);

    if (first !== second) {
      expect((await match(forgetToken, first)).body.message).toBe('OTP did not match');
    }
    expect((await match(forgetToken, second)).status).toBe(200);
  });

  it('rejects the post-OTP token (wrong purpose)', async () => {
    const { resetToken } = await verifiedResetToken();
    expect((await resend(resetToken)).status).toBe(400);
  });
});

describe('step 2: PATCH /auth/forgot-password-otp-match', () => {
  it('a wrong code is 400 and uses an attempt; 5 wrong tries lock the code', async () => {
    const forgetToken = (await sendCode()).body.data.forgetToken;
    const code = await lastCode();

    for (let i = 0; i < 5; i++) {
      const res = await match(forgetToken, otherThan(code));
      expect(res.status).toBe(400);
      expect(res.body.message).toBe('OTP did not match');
    }

    const locked = await match(forgetToken, code);
    expect(locked.status).toBe(429);
    expect(locked.body.message).toBe('Too many attempts. Please request a new code.');
  });

  it('an expired code is 400 Code expired', async () => {
    const forgetToken = (await sendCode()).body.data.forgetToken;
    const code = await lastCode();
    await VerificationCode.updateMany({}, { expiresAt: new Date(Date.now() - 1000) });

    const res = await match(forgetToken, code);
    expect(res.status).toBe(400);
    expect(res.body.message).toBe('Code expired. Please request a new one.');
  });

  it('rejects a missing, expired or wrong-purpose token', async () => {
    await sendCode();
    const code = await lastCode();

    const noToken = await request(app).patch(`${api}/auth/forgot-password-otp-match`).send({ otp: code });
    expect(noToken.status).toBe(401);
    expect(noToken.body.message).toBe('Authorization token is missing');

    const user = await User.findOne({ email });
    const expired = jwt.sign(
      { email, userId: user!._id.toString(), purpose: TOKEN_PURPOSE.RESET_OTP, exp: Math.floor(Date.now() / 1000) - 10 },
      'test-access-secret',
    );
    expect((await match(expired, code)).status).toBe(403);

    const { accessToken } = (await login(PASSWORD)).body.data;
    expect((await match(accessToken, code)).body.message).toBe('You are not authorised');
  });

  it('returns a reset-verified token for the right code', async () => {
    const { resetToken } = await verifiedResetToken();
    expect(jwt.decode(resetToken)).toMatchObject({ purpose: TOKEN_PURPOSE.RESET_VERIFIED });
  });
});

describe('step 3: PATCH /auth/forgot-password-reset', () => {
  it('full flow: new password works, old one fails, every session is revoked', async () => {
    const before = await login(PASSWORD);
    expect(before.status).toBe(200);
    const oldAccess = before.body.data.accessToken;

    const { resetToken } = await verifiedResetToken();
    const res = await reset(resetToken);

    expect(res.status).toBe(200);
    expect(res.body.message).toBe('Password reset successfully');
    expect(JSON.stringify(res.body)).not.toMatch(/password"|\$2[aby]\$/);
    expect(res.body.data).not.toHaveProperty('accessToken');

    // Stored as one bcrypt hash at the configured cost (not plain, not double-hashed).
    const stored = (await User.findOne({ email }).select('+password'))!.password!;
    expect(stored).toMatch(/^\$2[aby]\$04\$/);
    expect(await bcrypt.compare(NEW_PASSWORD, stored)).toBe(true);

    expect((await login(NEW_PASSWORD)).status).toBe(200);
    const old = await login(PASSWORD);
    expect(old.status).toBe(400);
    expect(old.body.message).toBe('Password does not match');

    const profile = await request(app).get(`${api}/users/my-profile`).set('Authorization', `Bearer ${oldAccess}`);
    expect(profile.status).toBe(401);
  });

  it('the code and both tokens work only once', async () => {
    const { forgetToken, code, resetToken } = await verifiedResetToken();
    expect((await reset(resetToken)).status).toBe(200);

    const again = await reset(resetToken, 'Another123');
    expect(again.status).toBe(400);
    expect(again.body.message).toBe('OTP not verified');

    const rematch = await match(forgetToken, code);
    expect(rematch.status).toBe(400);
    expect(rematch.body.message).toBe('Code expired. Please request a new one.');

    expect((await login(NEW_PASSWORD)).status).toBe(200);
    expect((await login('Another123')).status).toBe(400);
  });

  it('a resend after verifying keeps the reset token valid; the new code gives its own single reset', async () => {
    const { forgetToken, resetToken } = await verifiedResetToken();
    await skipCooldown();
    expect((await resend(forgetToken)).status).toBe(200);

    // The token names the verified code, which is still unconsumed.
    expect((await reset(resetToken)).status).toBe(200);
    const fresh = await lastCode();
    expect((await reset((await match(forgetToken, fresh)).body.data.forgetOtpMatchToken)).status).toBe(200);
  });

  it('rejects the pre-OTP token and an access token', async () => {
    const forgetToken = (await sendCode()).body.data.forgetToken;
    expect((await reset(forgetToken)).body.message).toBe('You are not authorised');

    const { accessToken } = (await login(PASSWORD)).body.data;
    expect((await reset(accessToken)).body.message).toBe('You are not authorised');
  });

  it('400 when the passwords differ; validation for a weak password; code stays usable', async () => {
    const { resetToken } = await verifiedResetToken();

    const differ = await reset(resetToken, NEW_PASSWORD, 'Different123');
    expect(differ.status).toBe(400);
    expect(differ.body.message).toBe('Password does not match');

    expect((await reset(resetToken, 'short')).status).toBe(400);

    expect((await reset(resetToken)).status).toBe(200);
  });

  it('400 User not found if the account was blocked after the code was verified; code not consumed', async () => {
    const { resetToken } = await verifiedResetToken();
    await User.updateOne({ email }, { status: 'blocked' });

    const res = await reset(resetToken);
    expect(res.status).toBe(400);
    expect(res.body.message).toBe('User not found');
    expect(await VerificationCode.countDocuments({ consumedAt: { $ne: null } })).toBe(0);
  });
});
