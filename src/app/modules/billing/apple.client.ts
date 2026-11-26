import {
  AppStoreServerAPIClient,
  Environment,
  ProductType,
  SignedDataVerifier,
  VerificationException,
  VerificationStatus,
} from '@apple/app-store-server-library';
import crypto from 'crypto';
import config from '../../config';
import { StoreEnvironment } from '../subscription/subscription.constants';
import { APPLE_ROOT_CERTIFICATES } from './appleRootCerts';
import { StoreApiError, StoreNotConfiguredError, StoreVerificationError } from './billing.errors';

// The only module that talks to Apple. Everything it returns is plain data
// (no library types), so billing logic and tests don't depend on the SDK.
// Tests mock this module; StoreKit 2 only (signed JWS transactions).

export interface AppleTransaction {
  transactionId: string;
  originalTransactionId: string;
  productId: string | null;
  bundleId: string | null;
  purchaseDate: Date | null;
  originalPurchaseDate: Date | null;
  expiresDate: Date | null;
  appAccountToken: string | null;
  environment: StoreEnvironment;
  price: number | null; // milliunits (1.99 = 1990)
  currency: string | null;
  storefront: string | null; // ISO 3166-1 alpha-3
  isFreeTrial: boolean;
  revocationDate: Date | null;
}

export interface AppleRenewal {
  autoRenew: boolean;
  gracePeriodExpiresDate: Date | null;
  isInBillingRetryPeriod: boolean;
}

// Apple status codes: 1 active, 2 expired, 3 billing retry, 4 billing grace
// period, 5 revoked.
export interface AppleSubscriptionStatus {
  status: number;
  transaction: AppleTransaction;
  renewal: AppleRenewal | null;
}

export interface AppleNotification {
  notificationUUID: string;
  notificationType: string;
  subtype: string | null;
  signedDate: Date | null;
  environment: StoreEnvironment;
  bundleId: string | null;
  signedTransactionInfo: string | null;
  signedRenewalInfo: string | null;
}

const ENV: Record<StoreEnvironment, Environment> = {
  production: Environment.PRODUCTION,
  sandbox: Environment.SANDBOX,
};

const toEnvironment = (value?: string): StoreEnvironment =>
  value === Environment.PRODUCTION ? 'production' : 'sandbox'; // Sandbox, Xcode, LocalTesting

const date = (ms?: number) => (typeof ms === 'number' ? new Date(ms) : null);

const roots = () =>
  APPLE_ROOT_CERTIFICATES.map((c) => {
    const der = Buffer.from(c.der, 'base64');
    if (crypto.createHash('sha256').update(der).digest('hex') !== c.sha256) {
      throw new Error(`Apple root certificate ${c.name} does not match its fingerprint`);
    }
    return der;
  });

const requireBundleId = () => {
  if (!config.billing.apple.bundleId) throw new StoreNotConfiguredError('APPLE_BUNDLE_ID is not set');
  return config.billing.apple.bundleId;
};

const verifiers = new Map<StoreEnvironment, SignedDataVerifier>();
const verifierFor = (env: StoreEnvironment) => {
  let v = verifiers.get(env);
  if (!v) {
    const appAppleId = config.billing.apple.appAppleId;
    if (env === 'production' && !appAppleId) throw new StoreNotConfiguredError('APPLE_APP_APPLE_ID is not set');
    // Online (OCSP) revocation checks in production only.
    v = new SignedDataVerifier(roots(), config.NODE_ENV === 'production', ENV[env], requireBundleId(), appAppleId);
    verifiers.set(env, v);
  }
  return v;
};

// A production server also accepts sandbox purchases: App Review buys with
// sandbox accounts against the production build.
const environmentsToTry = (): StoreEnvironment[] =>
  config.billing.apple.environment === 'sandbox' ? ['sandbox'] : ['production', 'sandbox'];

const verifyWithAny = async <T>(verify: (v: SignedDataVerifier) => Promise<T>): Promise<T> => {
  let lastError: unknown;
  for (const env of environmentsToTry()) {
    try {
      return await verify(verifierFor(env));
    } catch (err) {
      lastError = err;
      // Only a wrong environment is worth trying the next verifier for.
      if (!(err instanceof VerificationException && err.status === VerificationStatus.INVALID_ENVIRONMENT)) break;
    }
  }
  if (lastError instanceof StoreNotConfiguredError) throw lastError;
  const status = lastError instanceof VerificationException ? VerificationStatus[lastError.status] : 'UNKNOWN';
  throw new StoreVerificationError(`Apple signature verification failed (${status})`);
};

const toTransaction = (t: Awaited<ReturnType<SignedDataVerifier['verifyAndDecodeTransaction']>>): AppleTransaction => ({
  transactionId: String(t.transactionId ?? ''),
  originalTransactionId: String(t.originalTransactionId ?? t.transactionId ?? ''),
  productId: t.productId ?? null,
  bundleId: t.bundleId ?? null,
  purchaseDate: date(t.purchaseDate),
  originalPurchaseDate: date(t.originalPurchaseDate),
  expiresDate: date(t.expiresDate),
  appAccountToken: t.appAccountToken ? t.appAccountToken.toLowerCase() : null,
  environment: toEnvironment(t.environment as string),
  price: typeof t.price === 'number' ? t.price : null,
  currency: t.currency ?? null,
  storefront: t.storefront ?? null,
  isFreeTrial: t.offerDiscountType === 'FREE_TRIAL',
  revocationDate: date(t.revocationDate),
});

const toRenewal = (r: Awaited<ReturnType<SignedDataVerifier['verifyAndDecodeRenewalInfo']>>): AppleRenewal => ({
  autoRenew: r.autoRenewStatus === 1,
  gracePeriodExpiresDate: date(r.gracePeriodExpiresDate),
  isInBillingRetryPeriod: Boolean(r.isInBillingRetryPeriod),
});

// The app's Transaction.jwsRepresentation (StoreKit 2).
const verifyTransaction = async (signedTransaction: string): Promise<AppleTransaction> =>
  toTransaction(await verifyWithAny((v) => v.verifyAndDecodeTransaction(signedTransaction)));

const verifyRenewalInfo = async (signedRenewalInfo: string): Promise<AppleRenewal> =>
  toRenewal(await verifyWithAny((v) => v.verifyAndDecodeRenewalInfo(signedRenewalInfo)));

// App Store Server Notifications V2 `signedPayload`.
const verifyNotification = async (signedPayload: string): Promise<AppleNotification> => {
  const n = await verifyWithAny((v) => v.verifyAndDecodeNotification(signedPayload));
  return {
    notificationUUID: String(n.notificationUUID ?? ''),
    notificationType: String(n.notificationType ?? ''),
    subtype: n.subtype ? String(n.subtype) : null,
    signedDate: date(n.signedDate),
    environment: toEnvironment(n.data?.environment as string),
    bundleId: n.data?.bundleId ?? null,
    signedTransactionInfo: n.data?.signedTransactionInfo ?? null,
    signedRenewalInfo: n.data?.signedRenewalInfo ?? null,
  };
};

const apiClients = new Map<StoreEnvironment, AppStoreServerAPIClient>();
const apiFor = (env: StoreEnvironment) => {
  let c = apiClients.get(env);
  if (!c) {
    const { privateKey, keyId, issuerId } = config.billing.apple;
    if (!privateKey || !keyId || !issuerId) {
      throw new StoreNotConfiguredError('APPLE_PRIVATE_KEY, APPLE_KEY_ID and APPLE_ISSUER_ID are required');
    }
    c = new AppStoreServerAPIClient(privateKey, keyId, issuerId, requireBundleId(), ENV[env]);
    apiClients.set(env, c);
  }
  return c;
};

const callApple = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof StoreNotConfiguredError || err instanceof StoreVerificationError) throw err;
    throw new StoreApiError(`App Store Server API: ${(err as Error).message}`);
  }
};

// Current state of every subscription of the customer who owns
// `anyTransactionId` (App Store Server API, Get All Subscription Statuses).
const getSubscriptionStatuses = (anyTransactionId: string, env: StoreEnvironment) =>
  callApple(async () => {
    const res = await apiFor(env).getAllSubscriptionStatuses(anyTransactionId);
    const result: AppleSubscriptionStatus[] = [];
    for (const group of res.data ?? []) {
      for (const item of group.lastTransactions ?? []) {
        if (!item.signedTransactionInfo) continue;
        result.push({
          status: Number(item.status),
          transaction: await verifyTransaction(item.signedTransactionInfo),
          renewal: item.signedRenewalInfo ? await verifyRenewalInfo(item.signedRenewalInfo) : null,
        });
      }
    }
    return result;
  });

const MAX_HISTORY_PAGES = 10;

// Every auto-renewable transaction of that customer (renewals included), for
// restore and to backfill missed payments.
const getTransactionHistory = (anyTransactionId: string, env: StoreEnvironment) =>
  callApple(async () => {
    const transactions: AppleTransaction[] = [];
    let revision: string | null = null;
    for (let page = 0; page < MAX_HISTORY_PAGES; page++) {
      const res = await apiFor(env).getTransactionHistory(anyTransactionId, revision, {
        productTypes: [ProductType.AUTO_RENEWABLE],
      });
      for (const jws of res.signedTransactions ?? []) transactions.push(await verifyTransaction(jws));
      if (!res.hasMore || !res.revision) break;
      revision = res.revision;
    }
    return transactions;
  });

export const appleClient = {
  verifyTransaction,
  verifyRenewalInfo,
  verifyNotification,
  getSubscriptionStatuses,
  getTransactionHistory,
};
