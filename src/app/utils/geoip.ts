import { isIP } from 'node:net';
import config from '../config';

type GeoLookup = (ip: string) => { city?: string } | null;

// geoip-lite reads its whole offline database (~150 MB) into memory when
// required, so it is loaded on the first admin sign-in, not at boot.
// No network calls. GEOIP_ENABLED=false turns it off.
let lookup: GeoLookup | null | undefined;

const load = (): GeoLookup | null => {
  if (lookup !== undefined) return lookup;
  if (!config.geoip_enabled) return (lookup = null);
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const geoip = require('geoip-lite') as { lookup: GeoLookup };
    lookup = (ip) => geoip.lookup(ip);
  } catch {
    lookup = null;
  }
  return lookup;
};

// `::ffff:1.2.3.4` → `1.2.3.4`
export const normalizeIp = (ip?: string | null) =>
  ip ? (ip.startsWith('::ffff:') ? ip.slice(7) : ip) : null;

// City for a public IP, or null (private ranges, unknown, invalid, disabled).
// Only well-formed IPs reach geoip-lite (net.isIP is Node's strict parser),
// so junk or oversized strings never hit its IPv6 parser; a lookup error
// must not fail the admin sign-in.
export const cityForIp = (ip?: string | null): string | null => {
  const clean = normalizeIp(ip);
  if (!clean || clean.length > 45 || !isIP(clean)) return null;
  const geo = load();
  if (!geo) return null;
  try {
    return geo(clean)?.city || null;
  } catch {
    return null;
  }
};
