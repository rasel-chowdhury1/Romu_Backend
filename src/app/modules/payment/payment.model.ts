import { model, Schema } from 'mongoose';
import { TPayment } from './payment.interface';
import { PLANS, STORE_ENVIRONMENTS, STORES } from '../subscription/subscription.constants';
import { PAYMENT_TYPES } from './payment.constants';

const integerCents = {
  validator: (v: number) => Number.isInteger(v),
  message: '{PATH} must be an integer number of cents',
};

const paymentSchema = new Schema<TPayment>(
  {
    subscriptionId: { type: Schema.Types.ObjectId, ref: 'Subscription', required: true },
    // Set to null when the account is deleted; the row is kept for tax.
    userId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    // Copied from the user when known; store webhooks carry no email.
    customerEmail: { type: String, lowercase: true, trim: true },
    store: { type: String, enum: STORES, required: true },
    storeTransactionId: { type: String, required: true, trim: true },
    type: { type: String, enum: PAYMENT_TYPES, required: true },
    plan: { type: String, enum: PLANS, required: true },
    grossCents: { type: Number, required: true, validate: integerCents },
    storeFeeCents: { type: Number, required: true, validate: integerCents },
    netCents: { type: Number, required: true, validate: integerCents },
    currency: { type: String, required: true, uppercase: true, trim: true, minlength: 3, maxlength: 3 },
    country: { type: String, uppercase: true, trim: true, minlength: 2, maxlength: 2 },
    occurredAt: { type: Date, required: true },
    // Copied from the subscription; sandbox rows never count as earnings
    environment: { type: String, enum: STORE_ENVIRONMENTS, required: true, default: 'production' },
  },
  { collection: 'payments', timestamps: { createdAt: true, updatedAt: false } },
);

// Dedupes repeated store notifications.
paymentSchema.index({ storeTransactionId: 1 }, { unique: true });
paymentSchema.index({ occurredAt: 1 });
// Studio payments list / CSV (M4, M6b) and earnings (M5): production rows by date.
paymentSchema.index({ environment: 1, occurredAt: 1 });
paymentSchema.index({ store: 1, type: 1 });
// Studio user detail "First charge" (M3) and the account-delete detach.
paymentSchema.index({ userId: 1, occurredAt: 1 });

export const Payment = model<TPayment>('Payment', paymentSchema);
