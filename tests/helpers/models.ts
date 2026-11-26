import { Model } from 'mongoose';
import { User } from '../../src/app/modules/user/user.model';
import { VerificationCode } from '../../src/app/modules/verificationCode/verificationCode.model';
import { UserDevice } from '../../src/app/modules/userDevice/userDevice.model';
import { AuthSession } from '../../src/app/modules/authSession/authSession.model';
import { Category } from '../../src/app/modules/category/category.model';
import { Practice } from '../../src/app/modules/practice/practice.model';
import { Favorite } from '../../src/app/modules/favorite/favorite.model';
import { PracticeSession } from '../../src/app/modules/practiceSession/practiceSession.model';
import { Subscription } from '../../src/app/modules/subscription/subscription.model';
import { Payment } from '../../src/app/modules/payment/payment.model';
import { StoreNotification } from '../../src/app/modules/storeNotification/storeNotification.model';
import { Admin } from '../../src/app/modules/admin/admin.model';
import { AdminSession } from '../../src/app/modules/adminSession/adminSession.model';
import { AdminPasswordReset } from '../../src/app/modules/adminPasswordReset/adminPasswordReset.model';
import { AuditLog } from '../../src/app/modules/auditLog/auditLog.model';
import { JobLock } from '../../src/app/modules/jobLock/jobLock.model';

// Every collection in docs/SCHEMA.md.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const ALL_MODELS: Model<any>[] = [
  User,
  VerificationCode,
  UserDevice,
  AuthSession,
  Category,
  Practice,
  Favorite,
  PracticeSession,
  Subscription,
  Payment,
  StoreNotification,
  Admin,
  AdminSession,
  AdminPasswordReset,
  AuditLog,
  JobLock,
];

export const syncAllIndexes = () => Promise.all(ALL_MODELS.map((m) => m.syncIndexes()));
