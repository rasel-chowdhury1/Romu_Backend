import config from '../../config';
import { ALPHA3_TO_ALPHA2 } from './countryCodes';

// Amounts are stored in the currency's minor unit ("cents"): EUR 11.99 =
// 1199, JPY 1200 = 1200 (no decimals).
export const minorUnitDigits = (currency: string) => {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2; // unknown code: assume cents
  }
};

// Apple transaction prices are in milliunits (11.99 = 11990).
export const appleMilliunitsToMinor = (milliunits: number, currency: string) =>
  Math.round((milliunits * 10 ** minorUnitDigits(currency)) / 1000);

// Google Money: whole units (string) + nanos.
export const googleMoneyToMinor = (money: { units?: string | null; nanos?: number | null }, currency: string) =>
  Math.round((Number(money.units ?? 0) + (money.nanos ?? 0) / 1e9) * 10 ** minorUnitDigits(currency));

// Store fee is an estimate (STORE_FEE_RATE, 15% for the Small Business
// Programs); payouts come from the stores' financial reports. Works for
// negative (refund) amounts too.
export const splitStoreFee = (grossCents: number) => {
  const storeFeeCents = Math.round(grossCents * config.billing.storeFeeRate);
  return { grossCents, storeFeeCents, netCents: grossCents - storeFeeCents };
};

// Apple storefront "LTU" → "LT"; Google already sends "LT".
export const toCountryCode = (code?: string | null) => {
  if (!code) return undefined;
  const upper = code.toUpperCase();
  if (upper.length === 2) return upper;
  return ALPHA3_TO_ALPHA2[upper];
};
