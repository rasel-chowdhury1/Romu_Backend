import rateLimit from 'express-rate-limit';
import sendResponse from './sendResponse';
import httpStatus from 'http-status';
import config from '../config';

// Limits are per IP, 15-minute windows. Behind a reverse proxy, Express needs
// `trust proxy` set or every client shares the proxy's IP.
const WINDOW_MS = 15 * 60 * 1000;

const createLimiter = (max: number, message: string) =>
  rateLimit({
    windowMs: WINDOW_MS,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    // The test suite makes many requests from one IP.
    skip: () => config.NODE_ENV === 'test',
    handler: (req, res) =>
      sendResponse(res, {
        statusCode: httpStatus.TOO_MANY_REQUESTS, // 429
        success: false,
        message,
        data: null,
      }),
  });

// Applied to all requests
const rootlimiter = createLimiter(100, 'Too many requests from this device. Please try again later');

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
