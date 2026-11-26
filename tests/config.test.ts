import crypto from 'crypto';
import { parseTrustProxy } from '../src/app/config';
import { checkAppleNonce } from '../src/app/modules/auth/socialAuth.verify';

describe('TRUST_PROXY parsing', () => {
  it.each([
    [undefined, undefined],
    ['', undefined],
    ['true', true],
    ['false', false],
    ['1', 1],
    ['loopback, 10.0.0.0/8', 'loopback, 10.0.0.0/8'],
  ])('%p → %p', (input, expected) => {
    expect(parseTrustProxy(input)).toEqual(expected);
  });

  it('is applied to the Express app', () => {
    jest.isolateModules(() => {
      process.env.TRUST_PROXY = '1';
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const app = require('../src/app').default;
      expect(app.get('trust proxy')).toBe(1);
      delete process.env.TRUST_PROXY;
    });
  });
});

describe('Apple nonce check', () => {
  const raw = 'a-random-nonce-from-the-app-1234';
  const hashed = crypto.createHash('sha256').update(raw).digest('hex');

  it('accepts a token whose nonce is the SHA-256 of the raw nonce', () => {
    expect(() => checkAppleNonce(hashed, raw, true)).not.toThrow();
  });

  it('rejects a mismatched or missing token nonce', () => {
    expect(() => checkAppleNonce('something-else', raw, false)).toThrow(/Invalid Apple identity token/);
    expect(() => checkAppleNonce(undefined, raw, false)).toThrow(/Invalid Apple identity token/);
    // The raw nonce itself is not accepted in place of its hash.
    expect(() => checkAppleNonce(raw, raw, false)).toThrow(/Invalid Apple identity token/);
  });

  it('requires a nonce only when APPLE_REQUIRE_NONCE is on', () => {
    expect(() => checkAppleNonce(undefined, undefined, true)).toThrow(/nonce is required/);
    expect(() => checkAppleNonce(undefined, undefined, false)).not.toThrow();
  });
});
