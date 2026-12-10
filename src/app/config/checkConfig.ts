import jwt from 'jsonwebtoken';

// Startup check of the env keys the server cannot run without, or whose bad
// value would only fail later, mid-request (an empty OTP_TOKEN_EXPIRE_TIME
// once made every signup a 500 after the code was already emailed).
// Returns one line per problem, naming the key but never its value.
// server.ts refuses to start when the list isn't empty.

type Env = Record<string, string | undefined>;

// No default exists for these: without them nothing works.
const REQUIRED = ['DATABASE_URL', 'JWT_ACCESS_SECRET', 'PORT'] as const;

// jsonwebtoken `expiresIn` values; unset or empty = the built-in default.
const DURATIONS = ['JWT_ACCESS_EXPIRES_IN', 'OTP_TOKEN_EXPIRE_TIME'] as const;

// Checked with jwt.sign itself, so "valid" means exactly what signing accepts.
const isValidExpiresIn = (value: string): boolean => {
  try {
    jwt.sign({}, 'config-check', { expiresIn: value as jwt.SignOptions['expiresIn'] });
    return true;
  } catch {
    return false;
  }
};

export function checkConfig(env: Env = process.env): string[] {
  const problems: string[] = [];
  const value = (key: string) => env[key]?.trim() ?? '';

  for (const key of REQUIRED) {
    if (!value(key)) problems.push(`${key} is missing or empty (see .env.example)`);
  }

  for (const key of DURATIONS) {
    const v = value(key);
    if (!v) continue;
    // A bare number string is read as milliseconds by jsonwebtoken ("1200" = 1.2 s).
    if (/^\d+$/.test(v)) {
      problems.push(`${key} needs a unit, e.g. 20m or 1h (a bare number means milliseconds)`);
    } else if (!isValidExpiresIn(v)) {
      problems.push(`${key} is not a valid duration, e.g. 15m, 1h or 2d`);
    }
  }

  const codeMinutes = value('OTP_EXPIRE_TIME');
  if (codeMinutes && !(/^\d+$/.test(codeMinutes) && Number(codeMinutes) > 0)) {
    problems.push('OTP_EXPIRE_TIME must be a whole number of minutes, e.g. 10');
  }

  return problems;
}
