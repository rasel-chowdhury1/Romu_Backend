import httpStatus from 'http-status';
import { JwtPayload } from 'jsonwebtoken';
import AppError from '../error/AppError';
import catchAsync from '../utils/catchAsync';
import config from '../config';
import { getTokenFromRequest, verifyToken } from '../utils/tokenManage';
import { Admin } from '../modules/admin/admin.model';
import { AdminRole } from '../modules/admin/admin.constants';
import { ADMIN_TOKEN_KIND } from '../modules/adminSession/adminSession.constants';
import { adminSessionService } from '../modules/adminSession/adminSession.service';

// Content Studio routes. Verifies with the admin secret (an app token fails
// the signature check), requires kind 'admin' and a live admin session, then
// loads the Admin and checks isActive and the role. Sets req.admin.
const adminAuth = (...roles: AdminRole[]) =>
  catchAsync(async (req, _res, next) => {
    const token = getTokenFromRequest(req); // 401 when missing

    if (!config.jwt_admin_access_secret) {
      throw new AppError(httpStatus.INTERNAL_SERVER_ERROR, 'JWT_ADMIN_ACCESS_SECRET is not configured');
    }

    let decoded: JwtPayload;
    try {
      decoded = verifyToken({ token, access_secret: config.jwt_admin_access_secret });
    } catch {
      throw new AppError(httpStatus.UNAUTHORIZED, 'Invalid or expired token');
    }

    const { kind, adminId, sid, purpose } = decoded;
    if (kind !== ADMIN_TOKEN_KIND || !adminId || !sid || purpose) {
      throw new AppError(httpStatus.UNAUTHORIZED, 'Invalid access token');
    }

    if (!(await adminSessionService.isSessionActive(sid, adminId))) {
      throw new AppError(httpStatus.UNAUTHORIZED, 'Session expired. Please sign in again.');
    }

    const admin = await Admin.findById(adminId).select('role isActive').lean();
    if (!admin || !admin.isActive) {
      throw new AppError(httpStatus.UNAUTHORIZED, 'This admin account is not active');
    }

    // Role from the database, so a role change applies immediately.
    if (roles.length && !roles.includes(admin.role)) {
      throw new AppError(httpStatus.FORBIDDEN, 'Access denied. Insufficient privileges');
    }

    req.admin = { adminId: String(adminId), role: admin.role, sid: String(sid) };
    next();
  });

export default adminAuth;
