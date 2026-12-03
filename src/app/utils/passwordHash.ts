import bcrypt from 'bcrypt';
import config from '../config';
import { logger } from './logger';

// bcrypt cost (BCRYPT_SALT_ROUNDS). Each +1 doubles the work: 12 is about
// 0.25 s per hash, 20 was about 53 s and timed every login out.
export const BCRYPT_ROUNDS_DEFAULT = 12;
export const BCRYPT_ROUNDS_RECOMMENDED = { min: 10, max: 14 } as const;
// bcrypt's own limits; tests use 4.
const BCRYPT_ROUNDS_VALID = { min: 4, max: 31 } as const;

const parseRounds = (raw: unknown): number | null => {
  const n = Number(raw);
  return raw !== undefined && raw !== '' && Number.isInteger(n) && n >= BCRYPT_ROUNDS_VALID.min && n <= BCRYPT_ROUNDS_VALID.max
    ? n
    : null;
};

// The cost new hashes use. Unset or invalid → the default (and a startup warning).
export const bcryptRounds = (): number => parseRounds(config.bcrypt_salt_rounds) ?? BCRYPT_ROUNDS_DEFAULT;

export const hashSecret = (plain: string) => bcrypt.hash(plain, bcryptRounds());

// Startup check (server.ts). null when the setting is fine.
export const bcryptRoundsWarning = (raw: unknown = config.bcrypt_salt_rounds): string | null => {
  const n = parseRounds(raw);
  const { min, max } = BCRYPT_ROUNDS_RECOMMENDED;
  if (n === null) {
    return `BCRYPT_SALT_ROUNDS is unset or invalid (${String(raw ?? '')}): using ${BCRYPT_ROUNDS_DEFAULT}`;
  }
  if (n < min || n > max) {
    return (
      `BCRYPT_SALT_ROUNDS=${n} is outside ${min}–${max}: ` +
      (n > max ? 'every password check will be very slow (20 ≈ 53 s)' : 'hashes are weaker than recommended')
    );
  }
  return null;
};

// True when a stored bcrypt hash was made with a different cost than today's
// setting. Unparseable values are left alone.
export const needsRehash = (hash?: string | null): boolean => {
  if (!hash) return false;
  try {
    return bcrypt.getRounds(hash) !== bcryptRounds();
  } catch {
    return false;
  }
};

type PasswordDoc = {
  password?: string;
  save(options?: { validateModifiedOnly?: boolean }): Promise<unknown>;
};

// Call only after `plain` was verified against doc.password. Stores the same
// password re-hashed at the configured cost (the model's pre-save hook hashes
// it), so changing BCRYPT_SALT_ROUNDS migrates hashes on the next sign-in
// without anyone resetting a password. Never fails the sign-in.
export const upgradePasswordHash = async (doc: PasswordDoc, plain: string, label: string): Promise<boolean> => {
  if (!needsRehash(doc.password)) return false;
  const previous = doc.password;
  try {
    doc.password = plain;
    await doc.save({ validateModifiedOnly: true });
    return true;
  } catch (err) {
    doc.password = previous;
    logger.warn(`Password re-hash failed for ${label}: ${(err as Error).message}`);
    return false;
  }
};
