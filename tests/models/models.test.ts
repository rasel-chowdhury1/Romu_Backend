import mongoose, { Types } from 'mongoose';
import { clearTestDb, connectTestDb, disconnectTestDb } from '../helpers/db';
import { ALL_MODELS, syncAllIndexes } from '../helpers/models';
import { User } from '../../src/app/modules/user/user.model';
import { DEFAULT_NOTIFICATION_PREFERENCES } from '../../src/app/modules/user/user.constants';
import { Practice } from '../../src/app/modules/practice/practice.model';
import { PracticeSession } from '../../src/app/modules/practiceSession/practiceSession.model';
import { Payment } from '../../src/app/modules/payment/payment.model';
import { VerificationCode } from '../../src/app/modules/verificationCode/verificationCode.model';

const DUPLICATE_KEY = 11000;

const indexesOf = async (collection: string) =>
  mongoose.connection.collection(collection).indexes();

const meditation = (overrides: Record<string, unknown> = {}) => ({
  type: 'meditation',
  title: 'Letting go of the day',
  meditation: { categoryId: new Types.ObjectId(), style: 'guided', durationSeconds: 860 },
  ...overrides,
});

const breathing = (overrides: Record<string, unknown> = {}) => ({
  type: 'breathing',
  title: 'Calm down — long exhale',
  breathing: { inhaleSec: 4, holdInSec: 2, exhaleSec: 6, holdOutSec: 0 },
  ...overrides,
});

beforeAll(async () => {
  await connectTestDb();
  await syncAllIndexes();
});
afterEach(clearTestDb);
afterAll(disconnectTestDb);

describe('indexes (syncIndexes)', () => {
  it('creates every collection with its explicit SPEC table name', async () => {
    const names = ALL_MODELS.map((m) => m.collection.collectionName).sort();
    expect(names).toEqual(
      [
        'admin_password_resets', 'admin_sessions', 'admins', 'audit_logs', 'auth_sessions',
        'categories', 'favorites', 'job_locks', 'payments', 'practice_sessions', 'practices',
        'store_notifications', 'subscriptions', 'user_devices', 'users', 'verification_codes',
      ].sort(),
    );
  });

  it('syncIndexes is idempotent (nothing to drop or create on a second run)', async () => {
    for (const model of ALL_MODELS) {
      const diff = await model.diffIndexes();
      expect({ model: model.modelName, ...diff }).toEqual({
        model: model.modelName,
        toDrop: [],
        toCreate: [],
      });
    }
  });

  it('creates the SPEC §8 and unique indexes', async () => {
    const keysOf = async (c: string) => (await indexesOf(c)).map((i) => JSON.stringify(i.key));

    expect(await keysOf('practices')).toEqual(
      expect.arrayContaining([
        '{"isFeatured":1}',
        '{"type":1,"status":1,"isRecommended":1}',
        '{"playCount":-1}',
        '{"meditation.categoryId":1,"publishedAt":-1}',
      ]),
    );
    expect(await keysOf('practice_sessions')).toEqual(
      expect.arrayContaining(['{"clientSessionId":1}', '{"userId":1,"localDate":1}']),
    );
    expect(await keysOf('subscriptions')).toEqual(
      expect.arrayContaining(['{"originalTransactionId":1}', '{"userId":1,"status":1}']),
    );
    expect(await keysOf('payments')).toEqual(
      expect.arrayContaining([
        '{"storeTransactionId":1}',
        '{"occurredAt":1}',
        '{"environment":1,"occurredAt":1}',
        '{"store":1,"type":1}',
        '{"userId":1,"occurredAt":1}',
      ]),
    );
    expect(await keysOf('users')).toEqual(
      expect.arrayContaining([
        '{"email":1}',
        '{"createdAt":-1}',
        '{"socialAccounts.provider":1,"socialAccounts.providerUserId":1}',
      ]),
    );
    expect(await keysOf('audit_logs')).toEqual(
      expect.arrayContaining(['{"entityType":1,"createdAt":-1}']),
    );
    expect(await keysOf('favorites')).toEqual(
      expect.arrayContaining(['{"userId":1,"practiceId":1}']),
    );
  });

  it('creates TTL indexes for verification codes, auth sessions and admin resets', async () => {
    const ttl = async (c: string) =>
      (await indexesOf(c)).find((i) => i.key.expiresAt === 1)?.expireAfterSeconds;

    expect(await ttl('verification_codes')).toBe(86400);
    expect(await ttl('auth_sessions')).toBe(0);
    expect(await ttl('admin_password_resets')).toBe(86400);
  });
});

describe('unique constraints', () => {
  it('rejects a second user with the same email, case-insensitively', async () => {
    await User.create({ email: 'natasha@example.com', password: 'secret1' });
    await expect(
      User.create({ email: 'Natasha@Example.com', password: 'secret2' }),
    ).rejects.toMatchObject({ code: DUPLICATE_KEY });
  });

  it('rejects a duplicate practice_sessions.clientSessionId', async () => {
    const base = {
      userId: new Types.ObjectId(),
      practiceId: new Types.ObjectId(),
      clientSessionId: 'c0ffee00-0000-4000-8000-000000000001',
      startedAt: new Date(),
    };
    await PracticeSession.create(base);
    await expect(PracticeSession.create(base)).rejects.toMatchObject({ code: DUPLICATE_KEY });
  });

  it('rejects a duplicate payments.storeTransactionId', async () => {
    const payment = {
      subscriptionId: new Types.ObjectId(),
      store: 'apple',
      storeTransactionId: '2000000123456789',
      type: 'new',
      plan: 'monthly',
      grossCents: 999,
      storeFeeCents: 150,
      netCents: 849,
      currency: 'eur',
      occurredAt: new Date(),
    };
    const first = await Payment.create(payment);
    expect(first.currency).toBe('EUR');
    expect(first.customerEmail).toBeUndefined(); // optional
    await expect(Payment.create(payment)).rejects.toMatchObject({ code: DUPLICATE_KEY });
  });
});

describe('single featured practice (partial unique index)', () => {
  it('allows only one practice with isFeatured: true, across both types', async () => {
    await Practice.create(meditation({ isFeatured: true }));
    await expect(Practice.create(breathing({ isFeatured: true }))).rejects.toMatchObject({
      code: DUPLICATE_KEY,
    });
  });

  it('allows any number of non-featured practices', async () => {
    await Practice.create([meditation(), meditation({ title: 'Quiet the loop' }), breathing()]);
    expect(await Practice.countDocuments({ isFeatured: false })).toBe(3);
  });

  it('allows featuring another practice once the old one is unfeatured', async () => {
    const old = await Practice.create(meditation({ isFeatured: true }));
    await Practice.updateOne({ _id: old._id }, { isFeatured: false });
    await expect(Practice.create(breathing({ isFeatured: true }))).resolves.toBeDefined();
  });
});

describe('practice type / subdocument validation', () => {
  it('accepts a meditation with only meditation details', async () => {
    const p = await Practice.create(meditation());
    expect(p.status).toBe('draft');
    expect(p.breathing).toBeUndefined();
  });

  it('accepts a breathing exercise with only breathing details', async () => {
    const p = await Practice.create(breathing());
    expect(p.meditation).toBeUndefined();
    expect(p.breathing?.holdOutSec).toBe(0);
  });

  it('rejects a meditation without meditation details', async () => {
    await expect(Practice.create(meditation({ meditation: undefined }))).rejects.toThrow(
      /meditation details are required/,
    );
  });

  it('rejects a meditation that also has breathing details', async () => {
    await expect(
      Practice.create(meditation({ breathing: { inhaleSec: 4, exhaleSec: 6 } })),
    ).rejects.toThrow(/not allowed on a meditation/);
  });

  it('rejects a breathing exercise without breathing details', async () => {
    await expect(Practice.create(breathing({ breathing: undefined }))).rejects.toThrow(
      /breathing details are required/,
    );
  });

  it('rejects a breathing exercise that also has meditation details', async () => {
    await expect(
      Practice.create(
        breathing({ meditation: { categoryId: new Types.ObjectId(), style: 'guided' } }),
      ),
    ).rejects.toThrow(/not allowed on a breathing exercise/);
  });

  it('enforces admin field limits and subdocument rules', async () => {
    await expect(Practice.create(meditation({ title: 'x'.repeat(61) }))).rejects.toThrow(/title/);
    await expect(
      Practice.create(meditation({ meditation: { categoryId: new Types.ObjectId(), style: 'loud' } })),
    ).rejects.toThrow(/style/);
    await expect(
      Practice.create(breathing({ breathing: { inhaleSec: 0, exhaleSec: 6 } })),
    ).rejects.toThrow(/inhaleSec/);
  });

  it('keeps `type` immutable after create', async () => {
    const p = await Practice.create(meditation());
    p.set('type', 'breathing');
    expect(p.type).toBe('meditation');
  });
});

describe('user defaults', () => {
  it('creates notification preferences with the agreed defaults', async () => {
    const user = await User.create({ email: 'new@example.com', password: 'secret1' });
    expect(user.toObject().notificationPreferences).toEqual(DEFAULT_NOTIFICATION_PREFERENCES);
    expect(user.notificationPreferences.reminderDays).toBe(31); // Mon–Fri
  });

  it('starts stats at zero, unverified, with en / UTC', async () => {
    const user = await User.create({ email: 'stats@example.com', password: 'secret1' });
    expect(user.stats).toMatchObject({
      currentStreak: 0,
      bestStreak: 0,
      lastPracticeDate: null,
      totalSessions: 0,
      totalSeconds: 0,
    });
    expect(user.emailVerifiedAt).toBeNull();
    expect(user.language).toBe('en');
    expect(user.timezone).toBe('UTC');
    expect(user.toObject()).not.toHaveProperty('role');
  });

  it('hashes the password and never returns it in JSON', async () => {
    const user = await User.create({ email: 'hash@example.com', password: 'secret1' });
    const stored = await User.findById(user._id).select('+password');
    expect(stored!.password).not.toBe('secret1');
    expect(JSON.stringify(user)).not.toContain('password');
  });

  it('allows a user without a password (Apple/Google-only account)', async () => {
    await expect(
      User.create({
        email: 'apple@example.com',
        socialAccounts: [{ provider: 'apple', providerUserId: '001234.abc' }],
      }),
    ).resolves.toBeDefined();
  });
});

describe('other model rules', () => {
  it('requires targetEmail only for email_change codes', async () => {
    const base = {
      userId: new Types.ObjectId(),
      codeHash: 'hash',
      expiresAt: new Date(Date.now() + 60000),
    };
    await expect(VerificationCode.create({ ...base, purpose: 'email_change' })).rejects.toThrow(
      /targetEmail is required/,
    );
    await expect(
      VerificationCode.create({ ...base, purpose: 'email_verify', targetEmail: 'a@b.com' }),
    ).rejects.toThrow(/only allowed for email_change/);
    await expect(
      VerificationCode.create({ ...base, purpose: 'email_change', targetEmail: 'New@B.com' }),
    ).resolves.toMatchObject({ targetEmail: 'new@b.com' });
  });

  it('requires completedAt and localDate once a practice session is completed', async () => {
    const base = {
      userId: new Types.ObjectId(),
      practiceId: new Types.ObjectId(),
      clientSessionId: 'session-complete-check',
      startedAt: new Date(),
    };
    const started = await PracticeSession.create(base);
    expect(started.localDate).toBeNull();

    started.status = 'completed';
    await expect(started.save()).rejects.toThrow(/localDate is required/);

    started.completedAt = new Date();
    started.localDate = '2026-11-25';
    await expect(started.save()).resolves.toBeDefined();
  });
});
