import { Request } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import sendResponse from './sendResponse';
import httpStatus from 'http-status';
import config from '../config';
import { getTokenFromRequest, verifyToken } from './tokenManage';

// 15-minute windows. Per-IP limits need TRUST_PROXY behind a reverse proxy,
// or every client shares the proxy's IP.
const WINDOW_MS = 15 * 60 * 1000;

export const ROOT_LIMIT_PER_USER = 600;
export const ROOT_LIMIT_PER_IP = 100;

const skip = () => config.NODE_ENV === 'test';

const tooMany = (message: string) => (req: Request, res: Parameters<typeof sendResponse>[0]) =>
  sendResponse(res, {
    statusCode: httpStatus.TOO_MANY_REQUESTS, // 429
    success: false,
    message,
    data: null,
  });

// Per-IP limiter (anonymous and auth endpoints)
const createLimiter = (max: number, message: string) =>
  rateLimit({
    windowMs: WINDOW_MS,
    limit: max,
    standardHeaders: true,
    legacyHeaders: false,
    skip,
    handler: tooMany(message),
  });

// The user id from a valid access token, or null. Signature check only (no
// DB): enough to pick a rate-limit bucket; auth() still checks the session.
const userIdCache = new WeakMap<Request, string | null>();
const requesterUserId = (req: Request): string | null => {
  if (userIdCache.has(req)) return userIdCache.get(req)!;

  let userId: string | null = null;
  try {
    const decoded = verifyToken({
      token: getTokenFromRequest(req),
      access_secret: config.jwt_access_secret as string,
    });
    if (!decoded.purpose && decoded.userId && decoded.sid) userId = String(decoded.userId);
  } catch {
    // No or invalid token: anonymous
  }

  userIdCache.set(req, userId);
  return userId;
};

// Applied to all requests: signed-in users get their own bucket (so users
// behind one NAT don't share), anonymous requests are counted per IP.
const rootlimiter = rateLimit({
  windowMs: WINDOW_MS,
  limit: (req) => (requesterUserId(req) ? ROOT_LIMIT_PER_USER : ROOT_LIMIT_PER_IP),
  keyGenerator: (req) => {
    const userId = requesterUserId(req);
    return userId ? `user:${userId}` : `ip:${ipKeyGenerator(req.ip ?? '')}`;
  },
  standardHeaders: true,
  legacyHeaders: false,
  skip,
  handler: tooMany('Too many requests from this device. Please try again later'),
});

const loginLimiter = createLimiter(10, 'Too many login attempts. Please try again after 15 minutes.');

// Signup sends an OTP email
const createUserLimiter = createLimiter(10, 'Too many user creation attempts. Please try again after 15 minutes.');

const resendOtpLimiter = createLimiter(3, 'Too many OTP requests. Please try again after 15 minutes.');

// Code checks (signup verify, password-reset OTP match). Each code is also
// locked after 5 wrong attempts in the database.
const verifyOtpLimiter = createLimiter(10, 'Too many verification attempts. Please try again after 15 minutes.');

// Forgot password sends an OTP email
const forgotPasswordLimiter = createLimiter(5, 'Too many password reset requests. Please try again after 15 minutes.');

// Public contact form emails the admin
const contactLimiter = createLimiter(5, 'Too many messages. Please try again after 15 minutes.');

export const limiter = {
  contactLimiter,
  rootlimiter,
  loginLimiter,
  createUserLimiter,
  resendOtpLimiter,
  verifyOtpLimiter,
  forgotPasswordLimiter,
}
