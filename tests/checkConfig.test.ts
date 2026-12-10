// Startup config check and the code-lifetime defaults. An empty OTP_TOKEN_EXPIRE_TIME once made
// every signup a 500 after the code was emailed (jwt.sign rejects expiresIn "").
import jwt from 'jsonwebtoken';
import { checkConfig } from '../src/app/config/checkConfig';

const valid = {
  DATABASE_URL: 'mongodb://127.0.0.1:27018/romu?directConnection=true',
  JWT_ACCESS_SECRET: 'secret',
  PORT: '7010',
};

describe('checkConfig', () => {
  it('passes with the required keys and the duration keys unset or empty', () => {
    expect(checkConfig(valid)).toEqual([]);
    expect(checkConfig({ ...valid, OTP_TOKEN_EXPIRE_TIME: '', OTP_EXPIRE_TIME: '', JWT_ACCESS_EXPIRES_IN: '' })).toEqual([]);
  });

  it('passes valid durations', () => {
    expect(checkConfig({ ...valid, OTP_TOKEN_EXPIRE_TIME: '20m', JWT_ACCESS_EXPIRES_IN: '15m', OTP_EXPIRE_TIME: '10' })).toEqual([]);
    expect(checkConfig({ ...valid, OTP_TOKEN_EXPIRE_TIME: '1h', JWT_ACCESS_EXPIRES_IN: '2 days' })).toEqual([]);
  });

  it.each(['DATABASE_URL', 'JWT_ACCESS_SECRET', 'PORT'])('names a missing or empty %s', (key) => {
    const { [key as keyof typeof valid]: _, ...rest } = valid;
    expect(checkConfig(rest)).toEqual([`${key} is missing or empty (see .env.example)`]);
    expect(checkConfig({ ...valid, [key]: '   ' })).toEqual([`${key} is missing or empty (see .env.example)`]);
  });

  it('rejects an invalid duration and a bare number (jsonwebtoken reads it as milliseconds)', () => {
    expect(checkConfig({ ...valid, OTP_TOKEN_EXPIRE_TIME: 'soon' })).toEqual([
      'OTP_TOKEN_EXPIRE_TIME is not a valid duration, e.g. 15m, 1h or 2d',
    ]);
    expect(checkConfig({ ...valid, JWT_ACCESS_EXPIRES_IN: '900' })).toEqual([
      'JWT_ACCESS_EXPIRES_IN needs a unit, e.g. 20m or 1h (a bare number means milliseconds)',
    ]);
  });

  it.each(['0', '-5', '10m', 'ten'])('rejects OTP_EXPIRE_TIME=%s', (v) => {
    expect(checkConfig({ ...valid, OTP_EXPIRE_TIME: v })).toEqual(['OTP_EXPIRE_TIME must be a whole number of minutes, e.g. 10']);
  });

  it('lists every problem at once and never includes a value', () => {
    const problems = checkConfig({ JWT_ACCESS_SECRET: 'top-secret-value', OTP_TOKEN_EXPIRE_TIME: 'soon-ish' });
    expect(problems).toHaveLength(3);
    expect(problems.join('\n')).not.toMatch(/top-secret-value|soon-ish/);
  });
});

describe('code lifetime defaults', () => {
  const load = (env: Record<string, string>) => {
    const saved = { ...process.env };
    Object.assign(process.env, env);
    let config: typeof import('../src/app/config').default | undefined;
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      config = require('../src/app/config').default;
    });
    process.env = saved;
    return config!;
  };

  it('an empty OTP_TOKEN_EXPIRE_TIME / OTP_EXPIRE_TIME falls back to 20m / 10 minutes', () => {
    const config = load({ OTP_TOKEN_EXPIRE_TIME: '', OTP_EXPIRE_TIME: '' });
    expect(config.otp_token_expire_time).toBe('20m');
    expect(config.otp_expire_time).toBe('10');
    // The value the signup and reset tokens are signed with must be accepted by jwt.sign.
    expect(() => jwt.sign({}, 's', { expiresIn: config.otp_token_expire_time as jwt.SignOptions['expiresIn'] })).not.toThrow();
  });

  it('a set value is kept', () => {
    expect(load({ OTP_TOKEN_EXPIRE_TIME: '1h', OTP_EXPIRE_TIME: '5' })).toMatchObject({
      otp_token_expire_time: '1h',
      otp_expire_time: '5',
    });
  });
});
