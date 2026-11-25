import { model, Schema } from 'mongoose';
import { TStoreNotification } from './storeNotification.interface';
import { STORES } from '../subscription/subscription.constants';

// Raw log of every Apple / Google server notification.
const storeNotificationSchema = new Schema<TStoreNotification>(
  {
    store: { type: String, enum: STORES, required: true },
    // Apple notificationUUID / Google messageId
    notificationId: { type: String, required: true, trim: true },
    // DID_RENEW, REFUND, SUBSCRIPTION_CANCELED, …
    notificationType: { type: String, required: true },
    payload: { type: Schema.Types.Mixed, required: true },
    processedAt: { type: Date, default: null },
    error: { type: String, default: null },
  },
  {
    collection: 'store_notifications',
    timestamps: { createdAt: true, updatedAt: false },
  },
);

// Idempotency: a second insert of the same notification fails.
storeNotificationSchema.index({ notificationId: 1 }, { unique: true });

export const StoreNotification = model<TStoreNotification>(
  'StoreNotification',
  storeNotificationSchema,
);
