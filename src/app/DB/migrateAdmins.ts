/* eslint-disable no-console */
// npm run migrate:admins: moves legacy admins (users with role 'admin') to
// the admins collection as owners, removes those user documents (with the
// account-deletion cascade) and drops `role` from every user. Idempotent:
// a second run finds nothing to do.
import crypto from 'crypto';
import bcrypt from 'bcrypt';
import mongoose, { Types } from 'mongoose';
import config from '../config';
import { Admin } from '../modules/admin/admin.model';
import { ADMIN_ROLE } from '../modules/admin/admin.constants';
import { User } from '../modules/user/user.model';
import { USER_STATUS } from '../modules/user/user.constants';
import { userService } from '../modules/user/user.service';

export interface AdminMigrationSummary {
  found: number; // users with role 'admin'
  created: number; // new admins
  alreadyAdmin: number; // an admin with that email existed: left untouched
  removedUsers: number;
  roleUnset: number; // user documents that still had a `role` field
}

type LegacyAdmin = {
  _id: Types.ObjectId;
  name?: string;
  email: string;
  password?: string;
  status?: string;
  createdAt?: Date;
};

// A bcrypt hash nobody knows: for legacy admins without a password (social
// sign-in only). They set one through "Forgot password?".
const unusableHash = () =>
  bcrypt.hash(crypto.randomBytes(32).toString('hex'), Number(config.bcrypt_salt_rounds) || 10);

export const migrateAdmins = async (): Promise<AdminMigrationSummary> => {
  // `role` is no longer in the User schema: read the raw collection.
  const legacy = (await User.collection
    .find({ role: 'admin' }, { projection: { name: 1, email: 1, password: 1, status: 1, createdAt: 1 } })
    .toArray()) as unknown as LegacyAdmin[];

  const summary: AdminMigrationSummary = {
    found: legacy.length,
    created: 0,
    alreadyAdmin: 0,
    removedUsers: 0,
    roleUnset: 0,
  };

  for (const user of legacy) {
    const email = user.email.toLowerCase().trim();

    if (await Admin.exists({ email })) {
      summary.alreadyAdmin++;
    } else {
      // Raw insert: the password is already a bcrypt hash (the pre-save hook
      // would hash it again).
      const now = new Date();
      await Admin.collection.insertOne({
        name: (user.name || 'Admin').slice(0, 100),
        email,
        password: user.password || (await unusableHash()),
        role: ADMIN_ROLE.OWNER,
        isActive: user.status !== USER_STATUS.BLOCKED,
        lastLoginAt: null,
        lastLoginIp: null,
        lastLoginCity: null,
        createdAt: user.createdAt ?? now,
        updatedAt: now,
      });
      summary.created++;
    }

    // The admin exists now, so the old user can go (sessions, devices, … too).
    if (await userService.deleteAccount(user._id)) summary.removedUsers++;
  }

  const unset = await User.collection.updateMany({ role: { $exists: true } }, { $unset: { role: '' } });
  summary.roleUnset = unset.modifiedCount;

  return summary;
};

if (require.main === module) {
  (async () => {
    try {
      await mongoose.connect(config.database_url as string);
      await Admin.syncIndexes();
      const s = await migrateAdmins();
      console.log(
        `Admin migration: ${s.found} legacy admin user(s); ${s.created} admin(s) created, ` +
          `${s.alreadyAdmin} already existed; ${s.removedUsers} user document(s) removed; ` +
          `role removed from ${s.roleUnset} user(s).`,
      );
      await mongoose.disconnect();
    } catch (err) {
      console.error('Admin migration failed:', err instanceof Error ? err.message : err);
      await mongoose.disconnect();
      process.exit(1);
    }
  })();
}
