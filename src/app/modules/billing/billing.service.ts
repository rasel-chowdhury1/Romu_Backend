import { randomUUID } from 'crypto';
import httpStatus from 'http-status';
import { Types } from 'mongoose';
import AppError from '../../error/AppError';
import { User } from '../user/user.model';
import { subscriptionService } from '../subscription/subscription.service';

type Id = Types.ObjectId | string;

// The UUID the app passes to the store with every purchase (Apple
// appAccountToken / Google obfuscatedExternalAccountId). Created once, on
// first use, and never changed: it is how store events find the user.
const ensureAppAccountToken = async (userId: Id): Promise<string> => {
  const user = await User.findById(userId).select('appAccountToken').lean();
  if (!user) throw new AppError(httpStatus.NOT_FOUND, 'User not found');
  if (user.appAccountToken) return user.appAccountToken;

  // Atomic: two parallel first requests end up with the same token.
  const updated = await User.findOneAndUpdate(
    { _id: userId, $or: [{ appAccountToken: { $exists: false } }, { appAccountToken: null }] },
    { $set: { appAccountToken: randomUUID() } },
    { new: true },
  )
    .select('appAccountToken')
    .lean();
  if (updated?.appAccountToken) return updated.appAccountToken;

  const again = await User.findById(userId).select('appAccountToken').lean();
  return again!.appAccountToken!;
};

// GET /app/billing/config: everything the paywall needs to start a purchase.
const getConfig = async (userId: Id) => ({
  ...subscriptionService.planCatalog(),
  appAccountToken: await ensureAppAccountToken(userId),
});

export const billingService = {
  ensureAppAccountToken,
  getConfig,
};
