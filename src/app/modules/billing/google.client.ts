import { androidpublisher, androidpublisher_v3, auth as googleAuth } from '@googleapis/androidpublisher';
import { OAuth2Client } from 'google-auth-library';
import config from '../../config';
import { StoreApiError, StoreNotConfiguredError, StoreVerificationError } from './billing.errors';

// The only module that talks to Google Play. Tests mock it.

export type GoogleSubscriptionPurchase = androidpublisher_v3.Schema$SubscriptionPurchaseV2;
export type GoogleVoidedPurchase = androidpublisher_v3.Schema$VoidedPurchase;

let publisher: androidpublisher_v3.Androidpublisher | null = null;

const requirePackage = () => {
  if (!config.billing.google.packageName) throw new StoreNotConfiguredError('GOOGLE_PACKAGE_NAME is not set');
  return config.billing.google.packageName;
};

const api = () => {
  if (publisher) return publisher;
  const json = config.billing.google.serviceAccountJson;
  if (!json) throw new StoreNotConfiguredError('GOOGLE_SERVICE_ACCOUNT_JSON is not set');

  let credentials: Record<string, string>;
  try {
    credentials = JSON.parse(json);
  } catch {
    throw new StoreNotConfiguredError('GOOGLE_SERVICE_ACCOUNT_JSON is not valid JSON');
  }
  const auth = new googleAuth.GoogleAuth({
    credentials,
    scopes: ['https://www.googleapis.com/auth/androidpublisher'],
  });
  publisher = androidpublisher({ version: 'v3', auth });
  return publisher;
};

const httpStatusOf = (err: unknown) =>
  Number((err as { code?: unknown; status?: unknown }).code ?? (err as { status?: unknown }).status) || null;

const callGoogle = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof StoreNotConfiguredError) throw err;
    const status = httpStatusOf(err);
    // 400/404: a token Google doesn't know for our package (wrong app or forged).
    if (status === 400 || status === 404 || status === 410) {
      throw new StoreVerificationError('Google Play does not recognise this purchase for our app');
    }
    throw new StoreApiError(`Google Play Developer API: ${(err as Error).message}`);
  }
};

// purchases.subscriptionsv2.get: the authoritative subscription state.
const getSubscription = (purchaseToken: string) =>
  callGoogle(async () => {
    const res = await api().purchases.subscriptionsv2.get({ packageName: requirePackage(), token: purchaseToken });
    return res.data as GoogleSubscriptionPurchase;
  });

// Must happen within 3 days or Google refunds the purchase.
const acknowledge = (productId: string, purchaseToken: string) =>
  callGoogle(async () => {
    await api().purchases.subscriptions.acknowledge({
      packageName: requirePackage(),
      subscriptionId: productId,
      token: purchaseToken,
      requestBody: {},
    });
  });

// Voided Purchases API (refunds, chargebacks, revocations) since `since`.
const listVoidedPurchases = (since: Date) =>
  callGoogle(async () => {
    const result: GoogleVoidedPurchase[] = [];
    let token: string | undefined;
    for (let page = 0; page < 20; page++) {
      const res = await api().purchases.voidedpurchases.list({
        packageName: requirePackage(),
        startTime: String(since.getTime()),
        type: 1, // include subscriptions
        maxResults: 1000,
        token,
      });
      result.push(...(res.data.voidedPurchases ?? []));
      token = res.data.tokenPagination?.nextPageToken ?? undefined;
      if (!token) break;
    }
    return result;
  });

const oidc = new OAuth2Client();

// Pub/Sub push requests carry a Google-signed OIDC token for the
// subscription's service account and our audience. Throws
// StoreVerificationError unless both match.
const verifyPushToken = async (authorization?: string) => {
  const { pubsubAudience, pubsubServiceAccount } = config.billing.google;
  if (!pubsubAudience || !pubsubServiceAccount) {
    throw new StoreNotConfiguredError('GOOGLE_PUBSUB_AUDIENCE and GOOGLE_PUBSUB_SERVICE_ACCOUNT are required');
  }
  const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : null;
  if (!token) throw new StoreVerificationError('Missing Pub/Sub token');

  let payload;
  try {
    payload = (await oidc.verifyIdToken({ idToken: token, audience: pubsubAudience })).getPayload();
  } catch {
    throw new StoreVerificationError('Invalid Pub/Sub token');
  }
  if (!payload?.email_verified || payload.email !== pubsubServiceAccount) {
    throw new StoreVerificationError('Pub/Sub token is for another service account');
  }
};

export const googleClient = {
  packageName: () => requirePackage(),
  getSubscription,
  acknowledge,
  listVoidedPurchases,
  verifyPushToken,
};
