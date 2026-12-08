/* eslint-disable no-console */
// DEV ONLY: store subscriptions and payments for the TEST users, for the
// Content Studio Phase 4 screens (user subscription, Overview, earnings,
// payments export) and the D5 delete warning.
//
//   npm run seed:test-billing         subscriptions + payments for some test.userNN@example.com users
//   npm run seed:test-billing:clean   deletes the subscriptions and payments of test.*@example.com users
//
// Needs the TEST users (`npm run seed:test-users`). Refuses to run when
// NODE_ENV=production. Every subscription goes through the real billing
// path: store payloads (built with the Jest billing helpers) → mapAppleState
// / mapGoogleState → applyStoreState. The first state of a subscription is a
// `claim` (the app's verify call), later ones are `store` notifications
// replayed at the date they happened, so statuses, cancelledAt, payment
// types (new / renewal / refund), fees and minor units are what production
// would store. Dates are relative to today: payments fall in this month and
// the 3 before it.
//
// Re-running is safe: a scenario whose subscription already exists is
// skipped. Every store id starts with `TEST-`; --clean deletes the
// subscriptions of TEST users plus `TEST-` subscriptions left without a user
// (seed:test-users:clean only detaches billing rows), and their payments.
// Nothing else is touched.
import mongoose, { Types } from 'mongoose';
import config from '../src/app/config';
import { describeDatabaseUrl } from '../src/app/DB/bcryptCostReport';
import { User } from '../src/app/modules/user/user.model';
import { Subscription } from '../src/app/modules/subscription/subscription.model';
import { Payment } from '../src/app/modules/payment/payment.model';
import { StoreEnvironment } from '../src/app/modules/subscription/subscription.constants';
import { billingService } from '../src/app/modules/billing/billing.service';
import { mapAppleState, mapGoogleState, StoreState } from '../src/app/modules/billing/billing.mapping';
import { applyStoreState, SyncMode } from '../src/app/modules/billing/billing.sync';
import { minorUnitDigits } from '../src/app/modules/billing/money';
import { AppleRenewal, AppleTransaction } from '../src/app/modules/billing/apple.client';
import { GoogleSubscriptionPurchase } from '../src/app/modules/billing/google.client';
import { appleStatus, appleTx, googlePurchase } from '../tests/helpers/billing';

// Only these emails are ever touched by this script (same rule as seed:test-users).
const TEST_EMAIL = /^test\.[^@\s]+@example\.com$/;
const ID_PREFIX = 'TEST-';
const DAY = 24 * 60 * 60 * 1000;
const TRIAL_DAYS = 7;

const pad = (n: number) => String(n).padStart(2, '0');
const addMonths = (d: Date, months: number) => {
  const x = new Date(d);
  x.setUTCMonth(x.getUTCMonth() + months);
  return x;
};
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

type PlanKey = 'monthly' | 'yearly';
const PERIOD_MONTHS: Record<PlanKey, number> = { monthly: 1, yearly: 12 };
const PRODUCT: Record<PlanKey, string> = { monthly: 'romu_monthly', yearly: 'romu_yearly' };
// Store prices (EUR list prices; others are what a local storefront could charge).
const EUR = { monthly: { units: '7', nanos: 990000000 }, yearly: { units: '39', nanos: 990000000 } };

interface Ctx {
  userId: string;
  token: string; // the user's appAccountToken
  now: Date;
}

const apply = async (state: StoreState | null, mode: SyncMode, at: Date) => {
  if (!state) throw new Error('Store state mapped to nothing (pending purchase?)');
  if (!state.originalTransactionId.startsWith(ID_PREFIX)) throw new Error('Store id without TEST- prefix; aborting.');
  return applyStoreState(state, mode, { now: at });
};

// ---- Apple ------------------------------------------------------------------

interface AppleSeries {
  id: string; // e.g. TEST-A-03
  plan: PlanKey;
  lastPaid: Date; // purchase date of the newest paid transaction (trial end when paid = 0)
  paid: number; // number of paid periods
  trial?: boolean; // a 7-day free trial before the first paid period (default true)
  price?: number; // milliunits
  currency?: string;
  storefront?: string;
  environment?: StoreEnvironment;
}

// Transactions in order: optional trial, then one per paid period.
const appleSeries = (s: AppleSeries, token: string): AppleTransaction[] => {
  const step = PERIOD_MONTHS[s.plan];
  // With no paid period (still in trial), lastPaid is when the trial ends.
  const firstPaid = s.paid > 0 ? addMonths(s.lastPaid, -step * (s.paid - 1)) : s.lastPaid;
  const trial = s.trial ?? true;
  const start = trial ? new Date(firstPaid.getTime() - TRIAL_DAYS * DAY) : firstPaid;
  const originalTransactionId = `${s.id}-01`;
  const common = {
    originalTransactionId,
    productId: PRODUCT[s.plan],
    originalPurchaseDate: start,
    appAccountToken: token,
    environment: s.environment ?? 'production',
    currency: s.currency ?? 'EUR',
    storefront: s.storefront ?? 'LTU',
  };
  const txs: AppleTransaction[] = [];
  if (trial) {
    txs.push(appleTx({ ...common, transactionId: originalTransactionId, purchaseDate: start, expiresDate: firstPaid, isFreeTrial: true, price: 0 }));
  }
  for (let k = 0; k < s.paid; k++) {
    txs.push(
      appleTx({
        ...common,
        transactionId: `${s.id}-${pad(txs.length + 1)}`,
        purchaseDate: addMonths(firstPaid, step * k),
        expiresDate: addMonths(firstPaid, step * (k + 1)),
        isFreeTrial: false,
        price: s.price ?? (s.plan === 'monthly' ? 7990 : 39990),
      }),
    );
  }
  return txs;
};

interface AppleFinal {
  status: number; // App Store Server API status: 1 active, 2 expired, 4 grace, 5 revoked
  renewal?: Partial<AppleRenewal>;
  tx?: Partial<AppleTransaction>; // changes to the newest transaction (e.g. revocationDate)
  at?: Date; // when this event happened (default: now)
}

// One state per transaction (the purchase, then each renewal), then the
// scenario's events: what the store would have reported, in order.
const seedApple = async (ctx: Ctx, s: AppleSeries, events: AppleFinal[] = [{ status: 1 }]) => {
  const txs = appleSeries(s, ctx.token);
  for (let i = 0; i < txs.length; i++) {
    const mode: SyncMode = i === 0 ? { kind: 'claim', userId: ctx.userId } : { kind: 'store' };
    await apply(mapAppleState(appleStatus(1, txs[i], { autoRenew: true }), txs.slice(0, i + 1)), mode, txs[i].purchaseDate!);
  }
  const last = txs[txs.length - 1];
  for (const e of events) {
    const tx = { ...last, ...e.tx };
    // `seen` must carry the updated transaction, not the earlier copy of it.
    const seen = txs.map((t) => (t.transactionId === tx.transactionId ? tx : t));
    await apply(mapAppleState(appleStatus(e.status, tx, { autoRenew: true, ...e.renewal }), seen), { kind: 'store' }, e.at ?? ctx.now);
  }
};

// ---- Google -----------------------------------------------------------------

interface GoogleSeries {
  id: string; // e.g. 05 → token TEST-G-05, orders TEST-GPA-05, TEST-GPA-05..0, …
  plan: PlanKey;
  lastPaid: Date; // start of the newest paid period (trial end when paid = 0)
  paid: number;
  trial?: boolean; // default true
  price?: { currencyCode: string; units: string; nanos: number };
  region?: string;
}

// One purchase snapshot per billing period, as purchases.subscriptionsv2.get
// returns it at that time (Google only reports the latest order).
const googleSeries = (s: GoogleSeries, token: string): { purchase: GoogleSubscriptionPurchase; at: Date }[] => {
  const step = PERIOD_MONTHS[s.plan];
  const firstPaid = s.paid > 0 ? addMonths(s.lastPaid, -step * (s.paid - 1)) : s.lastPaid;
  const trial = s.trial ?? true;
  const start = trial ? new Date(firstPaid.getTime() - TRIAL_DAYS * DAY) : firstPaid;
  const orderBase = `${ID_PREFIX}GPA-${s.id}`;
  const price = s.price ?? { currencyCode: 'EUR', ...EUR[s.plan] };
  const base = (line: Record<string, unknown>) =>
    googlePurchase({
      regionCode: s.region ?? 'LT',
      startTime: start.toISOString(),
      externalAccountIdentifiers: { obfuscatedExternalAccountId: token },
      line: {
        productId: PRODUCT[s.plan],
        autoRenewingPlan: { autoRenewEnabled: true, recurringPrice: price },
        ...line,
      },
    });

  const out: { purchase: GoogleSubscriptionPurchase; at: Date }[] = [];
  if (trial) {
    out.push({
      at: start,
      purchase: base({
        expiryTime: firstPaid.toISOString(),
        offerDetails: { basePlanId: s.plan, offerId: 'free-trial-7d' },
        offerPhase: { freeTrial: {} },
        latestSuccessfulOrderId: orderBase,
      }),
    });
  }
  for (let k = 0; k < s.paid; k++) {
    // First order GPA.x, then GPA.x..0, GPA.x..1 (after a trial the first charge is ..0).
    const n = trial ? k : k - 1;
    out.push({
      at: addMonths(firstPaid, step * k),
      purchase: base({
        expiryTime: addMonths(firstPaid, step * (k + 1)).toISOString(),
        offerDetails: { basePlanId: s.plan, ...(trial && { offerId: 'free-trial-7d' }) },
        offerPhase: { basePrice: {} },
        latestSuccessfulOrderId: n < 0 ? orderBase : `${orderBase}..${n}`,
      }),
    });
  }
  return out;
};

interface GoogleEvent {
  state?: string; // subscriptionState (default active)
  autoRenew?: boolean;
  at?: Date;
}

const seedGoogle = async (ctx: Ctx, s: GoogleSeries, events: GoogleEvent[] = [{}]) => {
  const purchaseToken = `${ID_PREFIX}G-${s.id}`;
  const series = googleSeries(s, ctx.token);
  for (let i = 0; i < series.length; i++) {
    const mode: SyncMode = i === 0 ? { kind: 'claim', userId: ctx.userId } : { kind: 'store' };
    const { purchase, at } = series[i];
    await apply(mapGoogleState(purchaseToken, purchase, { now: at }), mode, at);
  }
  const last = series[series.length - 1].purchase;
  for (const e of events) {
    const at = e.at ?? ctx.now;
    const line = last.lineItems![0];
    const purchase: GoogleSubscriptionPurchase = {
      ...last,
      subscriptionState: e.state ?? 'SUBSCRIPTION_STATE_ACTIVE',
      lineItems: [
        { ...line, autoRenewingPlan: { ...line.autoRenewingPlan, autoRenewEnabled: e.autoRenew ?? true } },
      ],
    };
    await apply(mapGoogleState(purchaseToken, purchase, { now: at }), { kind: 'store' }, at);
  }
};

// ---- Scenarios --------------------------------------------------------------

interface Scenario {
  user: number; // test.userNN@example.com
  keys: string[]; // originalTransactionIds it creates (skip when the first exists)
  what: string;
  run: (ctx: Ctx) => Promise<void>;
}

const scenarios = (now: Date): Scenario[] => {
  const ago = (days: number) => new Date(now.getTime() - days * DAY);
  const ahead = (days: number) => new Date(now.getTime() + days * DAY);
  return [
    {
      user: 1,
      keys: ['TEST-A-01-01'],
      what: 'Apple monthly trial, day 3 of 7',
      // paid: 0 → only the trial transaction
      run: (c) => seedApple(c, { id: 'TEST-A-01', plan: 'monthly', lastPaid: ahead(5), paid: 0 }),
    },
    {
      user: 2,
      keys: ['TEST-G-02'],
      what: 'Google yearly trial, day 5 of 7',
      run: (c) => seedGoogle(c, { id: '02', plan: 'yearly', lastPaid: ahead(3), paid: 0 }),
    },
    {
      user: 3,
      keys: ['TEST-A-03-01'],
      what: 'Apple monthly, renewing (D5 delete warning)',
      run: (c) => seedApple(c, { id: 'TEST-A-03', plan: 'monthly', lastPaid: ago(3), paid: 4 }),
    },
    {
      user: 5,
      keys: ['TEST-G-05'],
      what: 'Google monthly, renewing',
      run: (c) => seedGoogle(c, { id: '05', plan: 'monthly', lastPaid: ago(5), paid: 3 }),
    },
    {
      user: 6,
      keys: ['TEST-A-06-01'],
      what: 'Apple yearly, active',
      run: (c) => seedApple(c, { id: 'TEST-A-06', plan: 'yearly', lastPaid: ago(50), paid: 1 }),
    },
    {
      user: 8,
      keys: ['TEST-G-08'],
      what: 'Google yearly, active',
      run: (c) => seedGoogle(c, { id: '08', plan: 'yearly', lastPaid: ago(20), paid: 1 }),
    },
    {
      user: 9,
      keys: ['TEST-A-09-01'],
      what: 'Apple monthly, grace period (renewal failed 4 days ago)',
      // The period ended 4 days ago; Apple grants up to 16 days of grace.
      run: (c) =>
        seedApple(c, { id: 'TEST-A-09', plan: 'monthly', lastPaid: addMonths(ago(4), -1), paid: 2 }, [
          { status: 4, renewal: { gracePeriodExpiresDate: ahead(12), isInBillingRetryPeriod: true }, at: ago(4) },
          { status: 4, renewal: { gracePeriodExpiresDate: ahead(12), isInBillingRetryPeriod: true } },
        ]),
    },
    {
      user: 10,
      keys: ['TEST-G-10'],
      what: 'Google monthly, cancelled 3 days ago, active until the period ends',
      run: (c) =>
        seedGoogle(c, { id: '10', plan: 'monthly', lastPaid: ago(18), paid: 2 }, [
          { state: 'SUBSCRIPTION_STATE_CANCELED', autoRenew: false, at: ago(3) },
          { state: 'SUBSCRIPTION_STATE_CANCELED', autoRenew: false },
        ]),
    },
    {
      user: 12,
      keys: ['TEST-A-12-01'],
      what: 'Apple monthly, cancelled then expired ~20 days ago',
      run: (c) =>
        seedApple(c, { id: 'TEST-A-12', plan: 'monthly', lastPaid: addMonths(ago(20), -1), paid: 2 }, [
          { status: 1, renewal: { autoRenew: false }, at: ago(30) },
          { status: 2, renewal: { autoRenew: false }, at: ago(20) },
        ]),
    },
    {
      user: 13,
      keys: ['TEST-A-13-01'],
      what: 'Apple monthly, refunded 10 days ago',
      run: (c) =>
        seedApple(c, { id: 'TEST-A-13', plan: 'monthly', lastPaid: ago(25), paid: 1 }, [
          { status: 5, renewal: { autoRenew: false }, tx: { revocationDate: ago(10) }, at: ago(10) },
        ]),
    },
    {
      user: 14,
      keys: ['TEST-A-14-01'],
      what: 'Apple monthly, SANDBOX (excluded from counts and earnings, D2)',
      run: (c) => seedApple(c, { id: 'TEST-A-14', plan: 'monthly', lastPaid: ago(2), paid: 2, environment: 'sandbox' }),
    },
    {
      user: 15,
      keys: ['TEST-A-15-01', 'TEST-G-15'],
      what: 'Two subscriptions: old Apple monthly cancelled (ends in ~6 days) + new Google yearly (current)',
      run: async (c) => {
        await seedApple(c, { id: 'TEST-A-15', plan: 'monthly', lastPaid: addMonths(ahead(6), -1), paid: 2 }, [
          { status: 1, renewal: { autoRenew: false }, at: ago(8) },
          { status: 1, renewal: { autoRenew: false } },
        ]);
        await seedGoogle(c, { id: '15', plan: 'yearly', lastPaid: ago(1), paid: 1, trial: false });
      },
    },
    {
      user: 16,
      keys: ['TEST-A-16-01'],
      what: 'Apple monthly in GBP (UK storefront, D3)',
      run: (c) =>
        seedApple(c, {
          id: 'TEST-A-16',
          plan: 'monthly',
          lastPaid: ago(4),
          paid: 3,
          price: 8990,
          currency: 'GBP',
          storefront: 'GBR',
        }),
    },
    {
      user: 17,
      keys: ['TEST-G-17'],
      what: 'Google yearly in PLN (Poland, D3)',
      run: (c) =>
        seedGoogle(c, {
          id: '17',
          plan: 'yearly',
          lastPaid: ago(12),
          paid: 1,
          price: { currencyCode: 'PLN', units: '249', nanos: 990000000 },
          region: 'PL',
        }),
    },
  ];
};

// ---- Summary ----------------------------------------------------------------

const money = (cents: number, currency: string) => `${currency} ${(cents / 10 ** minorUnitDigits(currency)).toFixed(minorUnitDigits(currency))}`;

const printSummary = async () => {
  const users = await User.find({ email: TEST_EMAIL }).select('_id email').sort({ email: 1 }).lean();
  const subs = await Subscription.find({ userId: { $in: users.map((u) => u._id) } }).sort({ startedAt: 1 }).lean();
  const payments = await Payment.find({ subscriptionId: { $in: subs.map((s) => s._id) } }).lean();

  const rows: Record<string, string>[] = [];
  for (const u of users) {
    const own = subs.filter((s) => String(s.userId) === String(u._id));
    const user = u.email.replace('@example.com', '');
    if (!own.length) {
      rows.push({ user, store: '—', plan: '—', status: '—', env: '—', autoRenew: '—', periodEnd: '—', payments: '—' });
      continue;
    }
    for (const s of own) {
      const ps = payments.filter((p) => String(p.subscriptionId) === String(s._id));
      const types = ['new', 'renewal', 'refund']
        .map((t) => [t, ps.filter((p) => p.type === t).length] as const)
        .filter(([, n]) => n)
        .map(([t, n]) => `${n} ${t}`)
        .join(', ');
      const totals = [...new Set(ps.map((p) => p.currency))]
        .map((cur) => money(ps.filter((p) => p.currency === cur).reduce((sum, p) => sum + p.grossCents, 0), cur))
        .join(' + ');
      rows.push({
        user,
        store: s.store,
        plan: s.plan,
        status: s.status,
        env: s.environment,
        autoRenew: s.autoRenew ? 'yes' : 'no',
        periodEnd: isoDay(s.currentPeriodEnd),
        payments: ps.length ? `${ps.length} (${types}) gross ${totals}` : '0',
      });
    }
  }
  console.table(rows);
};

// ---- Commands ---------------------------------------------------------------

// `now` lets tests pin the run day (the CLI uses the real time).
const seed = async (now = new Date()) => {
  let created = 0;
  for (const sc of scenarios(now)) {
    const email = `test.user${pad(sc.user)}@example.com`;
    if (!TEST_EMAIL.test(email)) throw new Error(`Unexpected email ${email}; aborting.`);
    const user = await User.findOne({ email }).select('_id').lean();
    if (!user) {
      console.log(`skip (no user): ${email}  [${sc.what}]`);
      continue;
    }
    if (await Subscription.exists({ originalTransactionId: sc.keys[0] })) {
      console.log(`skip (exists): ${email}  [${sc.what}]`);
      continue;
    }
    const userId = String(user._id);
    // The token the app gets from GET /app/billing/config and passes to the store.
    const token = await billingService.ensureAppAccountToken(userId);
    await sc.run({ userId, token, now });
    created++;
    console.log(`created: ${email}  [${sc.what}]`);
  }
  console.log(`Done: ${created} scenario(s) created.\n`);
  await printSummary();
};

const clean = async () => {
  const users = await User.find({ email: TEST_EMAIL }).select('_id email').lean();
  // Guard against a regex mistake: re-check every match.
  if (users.some((u) => !TEST_EMAIL.test(u.email))) throw new Error('Unexpected match; aborting.');

  const subs = await Subscription.find({
    $or: [
      { userId: { $in: users.map((u) => u._id) } },
      // Left behind by seed:test-users:clean (deleteAccount detaches billing rows).
      { userId: null, originalTransactionId: { $regex: `^${ID_PREFIX}` } },
    ],
  })
    .select('_id')
    .lean();
  if (!subs.length) {
    console.log('Nothing to clean: no subscriptions for test.*@example.com users.');
    return;
  }
  const subIds: Types.ObjectId[] = subs.map((s) => s._id);

  let paymentsDeleted = 0;
  let subsDeleted = 0;
  await mongoose.connection.transaction(async (session) => {
    paymentsDeleted = (await Payment.deleteMany({ subscriptionId: { $in: subIds } }, { session })).deletedCount;
    subsDeleted = (await Subscription.deleteMany({ _id: { $in: subIds } }, { session })).deletedCount;
  });
  console.log(`Done: ${subsDeleted} subscription(s) and ${paymentsDeleted} payment(s) deleted.`);
};

export const seedTestBilling = { seed, clean };

if (require.main === module) {
  (async () => {
    const isClean = process.argv.includes('--clean');
    const env = config.NODE_ENV ?? '(unset)';
    console.log(`Environment: NODE_ENV=${env}  database=${describeDatabaseUrl(config.database_url)}`);
    if (String(config.NODE_ENV).toLowerCase() === 'production') {
      console.error('Refusing to run: NODE_ENV is production. This script is for development data only.');
      process.exit(1);
    }

    try {
      await mongoose.connect(config.database_url as string);
      await (isClean ? clean() : seed());
      await mongoose.disconnect();
    } catch (err) {
      console.error(`${isClean ? 'Clean' : 'Seed'} failed:`, err instanceof Error ? err.message : err);
      await mongoose.disconnect();
      process.exit(1);
    }
  })();
}
