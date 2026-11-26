import config from '../src/app/config';
import { cityForIp, normalizeIp } from '../src/app/utils/geoip';

// Loads the real offline database (no network): ~150 MB, once, in this file.
describe('geo-IP', () => {
  it('finds the city for a public IP offline and null for private ones', () => {
    config.geoip_enabled = true;
    expect(cityForIp('::ffff:78.56.0.1')).toBe('Vilnius');
    expect(cityForIp('10.0.0.1')).toBeNull();
    expect(cityForIp('127.0.0.1')).toBeNull();
    expect(cityForIp(undefined)).toBeNull();
    expect(normalizeIp('::ffff:1.2.3.4')).toBe('1.2.3.4');
  });
});
