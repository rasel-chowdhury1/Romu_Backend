import { Types } from 'mongoose';
import {
  Plan,
  Store,
  StoreEnvironment,
  SubscriptionStatus,
} from './subscription.constants';

export interface TSubscription {
  userId: Types.ObjectId | null;
  plan: Plan;
  store: Store;
  originalTransactionId: string;
  status: SubscriptionStatus;
  autoRenew: boolean;
  trialEndsAt: Date | null;
  currentPeriodEnd: Date;
  startedAt: Date;
  cancelledAt: Date | null;
  environment: StoreEnvironment;
  productId: string | null;
  appAccountToken: string | null;
  lastSyncedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}
