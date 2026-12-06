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

  it('returns null for invalid input without throwing', () => {
    config.geoip_enabled = true;
    const junk = [
      '', 'not-an-ip', '999.1.1.1', '1.2.3', '012.034.056.078', '::ffff:', '[2001:db8::1]',
      'fe80::1%' + 'x'.repeat(10_000), '1:'.repeat(50_000), '1.2.3.4, 5.6.7.8', '<script>',
    ];
    for (const ip of junk) expect(cityForIp(ip)).toBeNull();
    expect(cityForIp(null)).toBeNull();
    // A valid IPv6 lookup works too (GeoLite IPv6 has no cities, so null or a string).
    expect(() => cityForIp('2001:4860:4860::8888')).not.toThrow();
  });
});
