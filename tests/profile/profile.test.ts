import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import request from 'supertest';
import { clearTestDb, connectTestDb, disconnectTestDb } from '../helpers/db';
import { syncAllIndexes } from '../helpers/models';
import { createVerifiedUser, PASSWORD } from '../helpers/users';

jest.mock('../../src/app/utils/eamilNotifiacation', () => ({
  otpSendEmail: jest.fn().mockResolvedValue(undefined),
  sendWelcomeEmail: jest.fn().mockResolvedValue(undefined),
}));

import app from '../../src/app';
import config from '../../src/app/config';
import { otpSendEmail } from '../../src/app/utils/eamilNotifiacation';
import { authServices } from '../../src/app/modules/auth/auth.service';
import { User } from '../../src/app/modules/user/user.model';
import { UserDevice } from '../../src/app/modules/userDevice/userDevice.model';
import { VerificationCode } from '../../src/app/modules/verificationCode/verificationCode.model';

const email = 'natasha@example.com';
let token: string;
let deviceId: string;

const sentCodes = otpSendEmail as jest.Mock;
const lastEmail = async () => {
  await new Promise((r) => setImmediate(r));
  return sentCodes.mock.calls.at(-1)![0] as { sentTo: string; otp: string };
};

const api = (method: 'get' | 'patch' | 'post', url: string, bearer = token) =>
  request(app)[method](`/api/v1/app${url}`).set('Authorization', `Bearer ${bearer}`);

const png = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 4, background: { r: 200, g: 120, b: 80, alpha: 0.5 } } }).png().toBuffer();

const fileOf = (key: string) => path.join(config.storage.uploadDir, key);

beforeAll(async () => {
  await connectTestDb();
  await syncAllIndexes();
});

beforeEach(async () => {
  await createVerifiedUser(email);
  const session = await authServices.login({ email, password: PASSWORD, device: { platform: 'ios', pushToken: 'token-a' } });
  token = session.accessToken;
  deviceId = session.deviceId!;
});

afterEach(async () => {
  await clearTestDb();
  sentCodes.mockClear();
});
afterAll(disconnectTestDb);

describe('GET / PATCH /app/profile', () => {
  it('updates the name only through the allow-list', async () => {
    const res = await api('patch', '/profile').send({ name: '  Ieva Kazlauskaitė ' }).expect(200);
    expect(res.body.data).toMatchObject({ name: 'Ieva Kazlauskaitė', email, avatarUrl: null, language: 'en' });

    await api('patch', '/profile').send({ name: '' }).expect(400);
  });
});

describe('POST /app/profile/avatar', () => {
  const upload = (buf: Buffer, filename = 'me.png', contentType = 'image/png') =>
    api('post', '/profile/avatar').attach('avatar', buf, { filename, contentType });

  it('crops a non-square PNG to a 400×400 JPEG under public/avatars', async () => {
    const res = await upload(await png(900, 300)).expect(200);

    const key = (await User.findOne({ email }))!.avatarUrl!;
    expect(key).toMatch(/^public\/avatars\/[0-9a-f-]+\.jpg$/);
    expect(res.body.data.avatarUrl).toMatch(new RegExp(`/media/${key}$`));

    const meta = await sharp(fs.readFileSync(fileOf(key))).metadata();
    expect(meta).toMatchObject({ format: 'jpeg', width: 400, height: 400 });
  });

  it('strips EXIF and other metadata', async () => {
    const withExif = await sharp(await png(400, 400))
      .jpeg()
      .withMetadata({ exif: { IFD0: { Copyright: 'secret-location', Artist: 'Natasha' } } })
      .toBuffer();
    expect((await sharp(withExif).metadata()).exif).toBeDefined();

    await upload(withExif, 'me.jpg', 'image/jpeg').expect(200);

    const stored = fs.readFileSync(fileOf((await User.findOne({ email }))!.avatarUrl!));
    const meta = await sharp(stored).metadata();
    expect(meta.exif).toBeUndefined();
    expect(stored.includes(Buffer.from('secret-location'))).toBe(false);
  });

  it('rejects a fake PNG (right name and mimetype, wrong bytes)', async () => {
    const res = await upload(Buffer.from('<?php echo "hi"; ?>'), 'evil.png', 'image/png').expect(400);
    expect(res.body.message).toMatch(/JPG or PNG/);
  });

  it('rejects other real image formats', async () => {
    const gif = await sharp({ create: { width: 300, height: 300, channels: 3, background: '#fff' } }).gif().toBuffer();
    await upload(gif, 'me.png', 'image/png').expect(400);
  });

  it('rejects images under 200 px on either side', async () => {
    const res = await upload(await png(199, 600)).expect(400);
    expect(res.body.message).toMatch(/at least 200×200/);
  });

  it('requires a file', async () => {
    await api('post', '/profile/avatar').expect(400);
  });

  it('deletes the old avatar after the new one is saved', async () => {
    await upload(await png(300, 300)).expect(200);
    const first = (await User.findOne({ email }))!.avatarUrl!;
    expect(fs.existsSync(fileOf(first))).toBe(true);

    await upload(await png(500, 500)).expect(200);
    const second = (await User.findOne({ email }))!.avatarUrl!;

    expect(second).not.toBe(first);
    expect(fs.existsSync(fileOf(first))).toBe(false);
    expect(fs.existsSync(fileOf(second))).toBe(true);
  });

  it('keeps the old avatar if the new upload is invalid', async () => {
    await upload(await png(300, 300)).expect(200);
    const first = (await User.findOne({ email }))!.avatarUrl!;

    await upload(await png(100, 100)).expect(400);

    expect((await User.findOne({ email }))!.avatarUrl).toBe(first);
    expect(fs.existsSync(fileOf(first))).toBe(true);
  });
});

describe('email change', () => {
  it('sends the code to the new address and switches the email on verify', async () => {
    const res = await api('post', '/profile/email').send({ email: 'Ieva.K@Example.com' }).expect(200);
    expect(res.body.data.targetEmail).toBe('ieva.k@example.com');

    const mail = await lastEmail();
    expect(mail.sentTo).toBe('ieva.k@example.com');

    const verified = await api('post', '/profile/email/verify').send({ otp: mail.otp }).expect(200);
    expect(verified.body.data.email).toBe('ieva.k@example.com');

    const user = await User.findById((await User.findOne({ email: 'ieva.k@example.com' }))!._id);
    expect(user!.emailVerifiedAt).toBeInstanceOf(Date);
    await expect(authServices.login({ email: 'ieva.k@example.com', password: PASSWORD })).resolves.toBeDefined();
  });

  it('refuses an address that belongs to another account when requesting', async () => {
    await createVerifiedUser('taken@example.com');
    await api('post', '/profile/email').send({ email: 'taken@example.com' }).expect(409);
    expect(sentCodes).not.toHaveBeenCalled();
  });

  it('refuses at verify if someone took the address in the meantime', async () => {
    await api('post', '/profile/email').send({ email: 'race@example.com' }).expect(200);
    const { otp } = await lastEmail();
    await createVerifiedUser('race@example.com');

    await api('post', '/profile/email/verify').send({ otp }).expect(409);
    expect(await User.exists({ email })).toBeTruthy();
  });

  it('rejects the current address and a wrong code', async () => {
    await api('post', '/profile/email').send({ email }).expect(400);

    await api('post', '/profile/email').send({ email: 'new@example.com' }).expect(200);
    const { otp } = await lastEmail();
    const wrong = otp === '000000' ? '111111' : '000000';
    await api('post', '/profile/email/verify').send({ otp: wrong }).expect(400);
    expect(await User.exists({ email })).toBeTruthy();
    expect(await VerificationCode.countDocuments({ purpose: 'email_change' })).toBe(1);
  });
});

describe('notification preferences', () => {
  it('returns the defaults and applies partial updates', async () => {
    const res = await api('get', '/notifications/preferences').expect(200);
    expect(res.body.data).toMatchObject({ dailyReminder: true, reminderTime: '21:00', reminderDays: 31 });

    const updated = await api('patch', '/notifications/preferences')
      .send({ reminderTime: '07:30', reminderDays: 127, weeklyRecap: true })
      .expect(200);
    expect(updated.body.data).toMatchObject({
      reminderTime: '07:30',
      reminderDays: 127,
      weeklyRecap: true,
      dailyReminder: true, // untouched
    });
  });

  it.each([
    [{ reminderTime: '25:00' }],
    [{ reminderTime: '7:30' }],
    [{ reminderDays: 128 }],
    [{ reminderDays: -1 }],
    [{ reminderDays: 1.5 }],
    [{ dailyReminder: 'yes' }],
    [{ somethingElse: true }],
    [{}],
  ])('rejects %p', async (body) => {
    await api('patch', '/notifications/preferences').send(body).expect(400);
  });
});

describe('language', () => {
  it('PATCH /app/profile/language sets en or lt', async () => {
    const res = await api('patch', '/profile/language').send({ language: 'lt' }).expect(200);
    expect(res.body.data).toEqual({ language: 'lt' });
    await api('patch', '/profile/language').send({ language: 'de' }).expect(400);
  });

  it('signup takes the initial language from Accept-Language', async () => {
    await request(app)
      .post('/api/v1/users/create')
      .set('Accept-Language', 'de-DE,lt;q=0.9,en;q=0.8')
      .send({ name: 'Jonas', email: 'jonas@example.com', password: 'Secret123' })
      .expect(200);
    expect((await User.findOne({ email: 'jonas@example.com' }))!.language).toBe('lt');

    await request(app)
      .post('/api/v1/users/create')
      .set('Accept-Language', 'fr-FR')
      .send({ email: 'marie@example.com', password: 'Secret123' })
      .expect(200);
    expect((await User.findOne({ email: 'marie@example.com' }))!.language).toBe('en');
  });
});

describe('PATCH /app/devices/:deviceId', () => {
  it('moves a push token from another user’s device', async () => {
    await createVerifiedUser('other@example.com');
    const other = await authServices.login({ email: 'other@example.com', password: PASSWORD, device: { platform: 'android' } });

    const res = await api('patch', `/devices/${other.deviceId}`, other.accessToken)
      .send({ pushToken: 'token-a', appVersion: '1.2.0' })
      .expect(200);
    expect(res.body.data).toMatchObject({ pushToken: 'token-a', appVersion: '1.2.0' });

    expect((await UserDevice.findById(deviceId))!.pushToken).toBeNull();
    expect(await UserDevice.countDocuments({ pushToken: 'token-a' })).toBe(1);
  });

  it('updates the user’s timezone and can clear the push token', async () => {
    await api('patch', `/devices/${deviceId}`).send({ timezone: 'Europe/Vilnius', pushToken: null }).expect(200);
    expect((await User.findOne({ email }))!.timezone).toBe('Europe/Vilnius');
    expect((await UserDevice.findById(deviceId))!.pushToken).toBeNull();
  });

  it('only touches the user’s own devices and validates the body', async () => {
    await createVerifiedUser('other@example.com');
    const other = await authServices.login({ email: 'other@example.com', password: PASSWORD });
    await api('patch', `/devices/${deviceId}`, other.accessToken).send({ appVersion: '9' }).expect(404);

    await api('patch', `/devices/${deviceId}`).send({ timezone: 'Mars/Olympus' }).expect(400);
    await api('patch', `/devices/${deviceId}`).send({ platform: 'ios' }).expect(400);
    await api('patch', `/devices/${deviceId}`).send({}).expect(400);
  });
});
