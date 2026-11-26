import { model, Schema } from 'mongoose';
import { TSubscription } from './subscription.interface';
import {
  PLANS,
  STORE_ENVIRONMENTS,
  STORES,
  SUBSCRIPTION_STATUS,
} from './subscription.constants';

const subscriptionSchema = new Schema<TSubscription>(
  {
    // Set to null when the account is deleted.
    userId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    plan: { type: String, enum: PLANS, required: true },
    store: { type: String, enum: STORES, required: true },
    // Apple original transaction id / Google purchase token
    originalTransactionId: { type: String, required: true, trim: true },
    status: {
      type: String,
      enum: Object.values(SUBSCRIPTION_STATUS),
      required: true,
    },
    autoRenew: { type: Boolean, default: true },
    trialEndsAt: { type: Date, default: null },
    currentPeriodEnd: { type: Date, required: true },
    startedAt: { type: Date, required: true },
    cancelledAt: { type: Date, default: null },
    environment: { type: String, enum: STORE_ENVIRONMENTS, required: true },
    // Store product (romu_monthly / romu_yearly)
    productId: { type: String, default: null },
    // The purchase's Apple appAccountToken / Google obfuscatedExternalAccountId
    appAccountToken: { type: String, lowercase: true, default: null },
    // Last time the state was re-read from the store
    lastSyncedAt: { type: Date, default: null },
  },
  { collection: 'subscriptions', timestamps: true },
);

subscriptionSchema.index({ originalTransactionId: 1 }, { unique: true });
subscriptionSchema.index({ userId: 1, status: 1 });

export const Subscription = model<TSubscription>('Subscription', subscriptionSchema);
