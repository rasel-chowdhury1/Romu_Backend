import { CookieOptions, Request, Response } from 'express';
import config from '../../config';
import {
  ADMIN_REFRESH_COOKIE,
  ADMIN_REFRESH_COOKIE_PATH,
} from '../adminSession/adminSession.constants';
import { adminSessionLifetimeMs } from '../adminSession/adminSession.service';

// httpOnly so page scripts can't read it, SameSite=Lax against cross-site
// POSTs, Secure in production, and only sent to /api/v1/admin/auth.
const baseOptions = (): CookieOptions => ({
  httpOnly: true,
  secure: config.NODE_ENV === 'production',
  sameSite: 'lax',
  path: ADMIN_REFRESH_COOKIE_PATH,
});

// Without "keep me signed in" it is a browser-session cookie; the server
// session still expires after ADMIN_SESSION_HOURS.
export const setRefreshCookie = (res: Response, refreshToken: string, keepSignedIn: boolean) =>
  res.cookie(ADMIN_REFRESH_COOKIE, refreshToken, {
    ...baseOptions(),
    ...(keepSignedIn && { maxAge: adminSessionLifetimeMs(true) }),
  });

export const clearRefreshCookie = (res: Response) => res.clearCookie(ADMIN_REFRESH_COOKIE, baseOptions());

export const readRefreshCookie = (req: Request): string | undefined => {
  const value = req.cookies?.[ADMIN_REFRESH_COOKIE];
  return typeof value === 'string' && value ? value : undefined;
};
