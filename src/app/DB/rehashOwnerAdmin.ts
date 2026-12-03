/* eslint-disable no-console */
// npm run migrate:rehash-owner              → dry run (default, writes nothing)
// npm run migrate:rehash-owner:apply        → re-hash
// (node dist/app/DB/rehashOwnerAdmin.js [--apply] in the image)
//
// Dry run is the default and writing needs an explicit --apply: PowerShell 5.1
// drops `--` in `npm run x -- --flag`, so a flag that only *disabled* writing
// could silently be lost.
//
// Moves the owner admin's (ADMIN_EMAIL) password hash to the current
// BCRYPT_SALT_ROUNDS without changing the password and without a sign-in, so
// lowering the cost (e.g. 20 → 12) doesn't depend on a first login that a
// proxy may time out. The hash is only replaced after ADMIN_PASSWORD has been
// verified against it. Idempotent. Other admins and app users are upgraded
// automatically at their next sign-in (upgradePasswordHash).
import bcrypt from 'bcrypt';
import mongoose from 'mongoose';
import config from '../config';
import { Admin } from '../modules/admin/admin.model';
import { bcryptRounds, needsRehash } from '../utils/passwordHash';

export type RehashOwnerStatus =
  | 'missing_env' // ADMIN_EMAIL / ADMIN_PASSWORD not set
  | 'not_found' // no admin with ADMIN_EMAIL
  | 'up_to_date' // already at the configured cost
  | 'password_mismatch' // ADMIN_PASSWORD isn't the current password: nothing changed
  | 'would_rehash' // dry run: verified, would re-hash
  | 'rehashed';

export interface RehashOwnerResult {
  status: RehashOwnerStatus;
  email?: string;
  fromRounds?: number;
  toRounds: number;
}

const roundsOf = (hash?: string) => {
  try {
    return hash ? bcrypt.getRounds(hash) : undefined;
  } catch {
    return undefined;
  }
};

export const rehashOwnerAdmin = async ({
  email = config.admin_email,
  password = config.admin_password,
  dryRun = false,
}: { email?: string; password?: string; dryRun?: boolean } = {}): Promise<RehashOwnerResult> => {
  const toRounds = bcryptRounds();
  if (!email || !password) return { status: 'missing_env', toRounds };

  const normalized = email.toLowerCase().trim();
  const admin = await Admin.findOne({ email: normalized }).select('+password');
  if (!admin) return { status: 'not_found', email: normalized, toRounds };

  const fromRounds = roundsOf(admin.password);
  const base = { email: normalized, fromRounds, toRounds };
  if (!needsRehash(admin.password)) return { status: 'up_to_date', ...base };

  // At the old cost this takes as long as one old sign-in (cost 20 ≈ 1 min).
  if (!(await Admin.isPasswordMatched(password, admin.password))) {
    return { status: 'password_mismatch', ...base };
  }
  if (dryRun) return { status: 'would_rehash', ...base };

  // Same password; the pre-save hook hashes it at the configured cost.
  admin.password = password;
  await admin.save({ validateModifiedOnly: true });
  return { status: 'rehashed', ...base };
};

const MESSAGES: Record<RehashOwnerStatus, (r: RehashOwnerResult) => string> = {
  missing_env: () => 'ADMIN_EMAIL / ADMIN_PASSWORD are not set: nothing to do.',
  not_found: (r) => `No admin with ${r.email}: nothing to do.`,
  up_to_date: (r) => `${r.email} is already at cost ${r.toRounds}: nothing to do.`,
  password_mismatch: (r) =>
    `ADMIN_PASSWORD does not match the current password of ${r.email}: nothing changed (still cost ${r.fromRounds}). ` +
    'The hash is upgraded automatically at that admin\'s next successful sign-in.',
  would_rehash: (r) => `Dry run: ${r.email} would be re-hashed from cost ${r.fromRounds} to ${r.toRounds}. Nothing written.`,
  rehashed: (r) => `${r.email} re-hashed from cost ${r.fromRounds} to ${r.toRounds}. The password is unchanged.`,
};

if (require.main === module) {
  (async () => {
    const dryRun = !process.argv.includes('--apply');
    try {
      await mongoose.connect(config.database_url as string);
      console.log(
        `${dryRun ? 'DRY RUN (nothing will be written; pass --apply to re-hash)' : 'APPLY'}. ` +
          `Target cost: ${bcryptRounds()}. Verifying the owner password at its current cost (cost 20 takes about a minute)…`,
      );
      const result = await rehashOwnerAdmin({ dryRun });
      console.log(MESSAGES[result.status](result));
      await mongoose.disconnect();
      if (result.status === 'password_mismatch') process.exit(2);
    } catch (err) {
      console.error('Owner re-hash failed:', err instanceof Error ? err.message : err);
      await mongoose.disconnect();
      process.exit(1);
    }
  })();
}
