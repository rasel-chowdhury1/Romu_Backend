import crypto from 'crypto';
import request from 'supertest';
import { SignJWT, generateKeyPair } from 'jose';
import { clearTestDb, connectTestDb, disconnectTestDb } from '../helpers/db';
import { syncAllIndexes } from '../helpers/models';
import { createVerifiedUser, PASSWORD } from '../helpers/users';
import app from '../../src/app';
import { authServices } from '../../src/app/modules/auth/auth.service';
import { User } from '../../src/app/modules/user/user.model';
import { APPLE_ROOT_CERTIFICATES } from '../../src/app/modules/billing/appleRootCerts';
import { appleClient } from '../../src/app/modules/billing/apple.client';
import { StoreVerificationError } from '../../src/app/modules/billing/billing.errors';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

beforeAll(async () => {
  await connectTestDb();
  await syncAllIndexes();
});
afterEach(clearTestDb);
afterAll(disconnectTestDb);

const tokenFor = async (email: string) => {
  await createVerifiedUser(email);
  return (await authServices.login({ email, password: PASSWORD })).accessToken;
};

describe('GET /app/billing/config', () => {
  it('returns the plans per store and a stable appAccountToken for the user', async () => {
    const token = await tokenFor('natasha@example.com');
    const res = await request(app).get('/api/v1/app/billing/config').set('Authorization', `Bearer ${token}`).expect(200);

    expect(res.body.data).toMatchObject({
      currency: 'EUR',
      trialDays: 7,
      appAccountToken: expect.stringMatching(UUID),
      plans: [
        {
          plan: 'monthly',
          price: 7.99,
          apple: { productId: 'romu_monthly' },
          google: { productId: 'romu_monthly', basePlanId: 'monthly', freeTrialOfferId: 'free-trial-7d' },
        },
        { plan: 'yearly', price: 39.99, pricePerMonth: 3.33, savePercent: 58, apple: { productId: 'romu_yearly' } },
      ],
    });

    const again = await request(app).get('/api/v1/app/billing/config').set('Authorization', `Bearer ${token}`).expect(200);
    expect(again.body.data.appAccountToken).toBe(res.body.data.appAccountToken);
    expect((await User.findOne({ email: 'natasha@example.com' }))!.appAccountToken).toBe(res.body.data.appAccountToken);
  });

  it('parallel first requests agree on one token; every user gets their own', async () => {
    const a = await tokenFor('a@example.com');
    const b = await tokenFor('b@example.com');
    const call = (t: string) => request(app).get('/api/v1/app/billing/config').set('Authorization', `Bearer ${t}`);

    const results = await Promise.all([call(a), call(a), call(a), call(b)]);
    const tokens = results.map((r) => r.body.data.appAccountToken);
    expect(new Set(tokens.slice(0, 3)).size).toBe(1);
    expect(tokens[3]).not.toBe(tokens[0]);
  });

  it('needs a signed-in app user', async () => {
    await request(app).get('/api/v1/app/billing/config').expect(401);
  });
});

describe('Apple signature verification (real verifier, no mocks)', () => {
  it('embeds the Apple roots unchanged', () => {
    for (const c of APPLE_ROOT_CERTIFICATES) {
      const der = Buffer.from(c.der, 'base64');
      expect(crypto.createHash('sha256').update(der).digest('hex')).toBe(c.sha256);
      expect(new crypto.X509Certificate(der).subject).toMatch(/O=Apple Inc\./);
    }
  });

  it('rejects garbage and JWS not signed through the Apple chain', async () => {
    await expect(appleClient.verifyTransaction('not-a-jws')).rejects.toBeInstanceOf(StoreVerificationError);

    // Well-formed ES256 JWS that names Apple's real root in x5c but is
    // signed with our own key: the chain/signature check must fail.
    const { privateKey } = await generateKeyPair('ES256');
    const root = APPLE_ROOT_CERTIFICATES[0].der;
    const forged = await new SignJWT({
      bundleId: 'app.romu.ios',
      transactionId: '2000000000000001',
      originalTransactionId: '2000000000000001',
      productId: 'romu_monthly',
      environment: 'Production',
      signedDate: Date.now(),
    })
      .setProtectedHeader({ alg: 'ES256', x5c: [root, root, root] })
      .sign(privateKey);

    await expect(appleClient.verifyTransaction(forged)).rejects.toBeInstanceOf(StoreVerificationError);
    await expect(appleClient.verifyNotification(forged)).rejects.toBeInstanceOf(StoreVerificationError);
  });
});
