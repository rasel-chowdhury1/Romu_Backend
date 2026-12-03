/* eslint-disable no-console */
// npm run check:bcrypt-costs   (in the image: node dist/app/DB/bcryptCostReport.js)
//
// READ-ONLY. Prints which database this environment is connected to (host and
// name, never credentials) and how many stored bcrypt hashes use each cost.
// Run it before and after a BCRYPT_SALT_ROUNDS migration (docs/BCRYPT_MIGRATION.md).
import mongoose from 'mongoose';
import config from '../config';
import { bcryptRounds, bcryptRoundsWarning } from '../utils/passwordHash';

export interface CostCount {
  cost: string; // e.g. "$2b$20$"
  count: number;
}

export interface BcryptCostReport {
  database: string;
  configuredRounds: number;
  admins: { total: number; hashes: CostCount[] };
  users: { total: number; hashes: CostCount[] };
  liveVerificationCodes: CostCount[];
}

const costCounts = async (collection: string, field: string, extra: Record<string, unknown> = {}) => {
  const rows = await mongoose.connection
    .collection(collection)
    .aggregate<{ _id: string; count: number }>([
      { $match: { [field]: { $type: 'string' }, ...extra } },
      { $group: { _id: { $substrCP: [`$${field}`, 0, 7] }, count: { $sum: 1 } } },
      { $sort: { _id: 1 } },
    ])
    .toArray();
  return rows.map((r) => ({ cost: r._id, count: r.count }));
};

export const bcryptCostReport = async (): Promise<BcryptCostReport> => {
  const db = mongoose.connection;
  return {
    database: db.name,
    configuredRounds: bcryptRounds(),
    admins: { total: await db.collection('admins').countDocuments(), hashes: await costCounts('admins', 'password') },
    users: { total: await db.collection('users').countDocuments(), hashes: await costCounts('users', 'password') },
    liveVerificationCodes: await costCounts('verification_codes', 'codeHash', { expiresAt: { $gt: new Date() } }),
  };
};

// "mongodb+srv://user:pass@host/db?x" → "host/db" (no credentials, no options)
export const describeDatabaseUrl = (url?: string) => {
  const m = /^mongodb(?:\+srv)?:\/\/(?:[^@/]*@)?([^/?]+)\/?([^?]*)/.exec(url ?? '');
  return m ? `${m[1]}/${m[2] || '(default)'}` : '(DATABASE_URL not set)';
};

const line = (counts: CostCount[]) => counts.map((c) => `${c.cost} ×${c.count}`).join(', ') || 'none';

if (require.main === module) {
  (async () => {
    try {
      console.log(`Environment: NODE_ENV=${config.NODE_ENV ?? '(unset)'}  database=${describeDatabaseUrl(config.database_url)}`);
      await mongoose.connect(config.database_url as string);
      const r = await bcryptCostReport();
      const warning = bcryptRoundsWarning();
      console.log(`BCRYPT_SALT_ROUNDS in use: ${r.configuredRounds}${warning ? `  (warning: ${warning})` : ''}`);
      console.log(`admins: ${r.admins.total} total; hashes: ${line(r.admins.hashes)}`);
      console.log(`users:  ${r.users.total} total; password hashes: ${line(r.users.hashes)}`);
      console.log(`live verification codes: ${line(r.liveVerificationCodes)}`);
      await mongoose.disconnect();
    } catch (err) {
      console.error('Report failed:', err instanceof Error ? err.message : err);
      await mongoose.disconnect();
      process.exit(1);
    }
  })();
}
