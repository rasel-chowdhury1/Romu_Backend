import crypto from 'crypto';

// Cryptographically random 6-digit code, zero-padded ("004213").
export const generateOtp = () => crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
