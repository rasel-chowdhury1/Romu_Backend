import { JwtPayload } from 'jsonwebtoken';
import { AdminRole } from '../modules/admin/admin.constants';

declare global {
  namespace Express {
    interface Request {
      // Set by auth() (app users)
      user: JwtPayload;
      // Set by adminAuth() (Content Studio)
      admin: { adminId: string; role: AdminRole; sid: string };
    }
  }
}
