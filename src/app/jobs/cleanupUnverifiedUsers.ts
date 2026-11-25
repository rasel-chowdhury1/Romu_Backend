import { User } from '../modules/user/user.model';
import { USER_ROLE } from '../modules/user/user.constants';
import { userService } from '../modules/user/user.service';
import { logger } from '../utils/logger';

export const UNVERIFIED_USER_MAX_AGE_HOURS = 48;

// Deletes email/password signups that were never verified, with the same
// cascade as account deletion. A TTL index can't do this (it can't filter on
// emailVerifiedAt: null). Matches an explicit null only, so legacy documents
// without the field are never touched; admins are never touched.
export const cleanupUnverifiedUsers = async (now = new Date()) => {
  const cutoff = new Date(now.getTime() - UNVERIFIED_USER_MAX_AGE_HOURS * 60 * 60 * 1000);

  const candidates = await User.find({
    emailVerifiedAt: { $type: 'null' },
    role: USER_ROLE.USER,
    createdAt: { $lt: cutoff },
  })
    .select('_id')
    .lean();

  let deleted = 0;
  let failed = 0;

  // One at a time: each deletion is its own transaction.
  for (const { _id } of candidates) {
    try {
      if (await userService.deleteAccount(_id, { onlyIfUnverified: true })) deleted++;
    } catch (err) {
      failed++;
      logger.error(`Unverified-user cleanup failed for ${_id}: ${(err as Error).message}`);
    }
  }

  return { deleted, failed };
};
