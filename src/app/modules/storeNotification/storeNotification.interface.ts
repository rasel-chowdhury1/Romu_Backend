import { Store } from '../subscription/subscription.constants';

export interface TStoreNotification {
  store: Store;
  notificationId: string;
  notificationType: string;
  payload: Record<string, unknown>;
  processedAt: Date | null;
  error: string | null;
  attempts: number;
  lastAttemptAt: Date | null;
  createdAt: Date;
}
