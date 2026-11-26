import { Request } from 'express';
import jwt, { JwtPayload, Secret } from 'jsonwebtoken';
import AppError from '../error/AppError';
import httpStatus from 'http-status';

// Short-lived tokens issued during signup / password reset carry a `purpose`
// claim so one step's token can't be replayed at another step, or used as a
// login token.
export const TOKEN_PURPOSE = {
  SIGNUP: 'signup',
  RESET_OTP: 'reset-otp',
  RESET_VERIFIED: 'reset-verified',
} as const;

interface CreateTokenParams {
  payload: JwtPayload;
  access_secret: Secret;
  // Seconds or a duration string such as '15m' (often from env)
  expity_time: string | number;
}

// interface CreateTokenParams {
//   payload: object;
//   access_secret: Secret;
//   expiry_time: StringValue | number;
// }

interface VerifyTokenParams {
  token: string;
  access_secret: string;
}

const createToken = ({
  payload,
  access_secret,
  expity_time,
}: CreateTokenParams): string => {
  const token = jwt.sign(payload, access_secret, {
    // jsonwebtoken types only accept literal durations; env strings are checked at runtime.
    expiresIn: expity_time as jwt.SignOptions['expiresIn'],
  });

  return token;
};

const verifyToken = ({
  token,
  access_secret,
}: VerifyTokenParams): JwtPayload => {
  try {
    return jwt.verify(token, access_secret) as JwtPayload;
  } catch (err) {
    throw new AppError(httpStatus.FORBIDDEN, 'You are not authorized!');
  }
};

// Reads the token from `Authorization: Bearer <token>` or a raw `token` header.
const getTokenFromRequest = (req: Request): string => {
  const raw = req.headers?.authorization || req.headers?.token;
  const header = Array.isArray(raw) ? raw[0] : raw;
  const token = header?.startsWith('Bearer ') ? header.slice(7) : header;

  if (!token) {
    throw new AppError(
      httpStatus.UNAUTHORIZED,
      'Authorization token is missing',
    );
  }

  return token;
};

export { createToken, verifyToken, getTokenFromRequest };
