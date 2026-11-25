import crypto from 'crypto';
import { NextFunction, Request, Response } from 'express';
import config from '../config';

const safeEqual = (a: string, b: string) => {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
};

// HTTP Basic auth for the server monitoring page (GET /), using
// MONITOR_USERNAME / MONITOR_PASSWORD. Without both set, access is denied.
const monitorAuth = (req: Request, res: Response, next: NextFunction) => {
  const username = config.monitor_username;
  const password = config.monitor_password;

  const header = req.headers.authorization || '';
  const [scheme, encoded] = header.split(' ');

  if (username && password && scheme === 'Basic' && encoded) {
    const decoded = Buffer.from(encoded, 'base64').toString('utf8');
    const separator = decoded.indexOf(':');
    const user = decoded.slice(0, separator);
    const pass = decoded.slice(separator + 1);

    if (separator !== -1 && safeEqual(user, username) && safeEqual(pass, password)) {
      return next();
    }
  }

  res.setHeader('WWW-Authenticate', 'Basic realm="Server monitoring"');
  res.status(401).send('Authentication required');
};

export default monitorAuth;
