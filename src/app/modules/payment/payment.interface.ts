import { Types } from 'mongoose';
import { Plan, Store } from '../subscription/subscription.constants';
import { PaymentType } from './payment.constants';

export interface TPayment {
  subscriptionId: Types.ObjectId;
  userId: Types.ObjectId | null;
  customerEmail?: string;
  store: Store;
  storeTransactionId: string;
  type: PaymentType;
  plan: Plan;
  grossCents: number; // negative for refunds
  storeFeeCents: number;
  netCents: number;
  currency: string;
  country?: string;
  occurredAt: Date;
  createdAt: Date;
}
