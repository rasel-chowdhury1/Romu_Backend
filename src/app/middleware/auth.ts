import httpStatus from 'http-status';
import AppError from '../error/AppError';
import catchAsync from '../utils/catchAsync';
import { getTokenFromRequest, verifyToken } from '../utils/tokenManage';
import config from '../config';
import { User } from '../modules/user/user.model';
import { USER_STATUS } from '../modules/user/user.constants';
import { authSessionService } from '../modules/authSession/authSession.service';

// App users only (admins use adminAuth). Every app user has the same access.
const auth = () => {
  return catchAsync(async (req, res, next) => {
    // 1️⃣ Missing Token → 401 Unauthorized
    const token = getTokenFromRequest(req);

    // 2️⃣ Invalid or Expired Token → 403 Forbidden
    let decodeData;
    try {
      decodeData = verifyToken({
        token,
        access_secret: config.jwt_access_secret as string,
      });
    } catch (error) {
      throw new AppError(httpStatus.FORBIDDEN, 'Invalid or expired token');
    }

    const { userId, purpose, sid, kind } = decodeData;

    // Signup / password-reset tokens share the access secret; they are not
    // login tokens. Admin tokens (kind 'admin') never pass app auth, even if
    // the two secrets were misconfigured to be equal. Every access token
    // belongs to a session.
    if (purpose || kind || !userId || !sid) {
      throw new AppError(httpStatus.UNAUTHORIZED, 'Invalid access token');
    }

    // Logout, password change, block and theft detection revoke sessions;
    // their access tokens stop working immediately.
    if (!(await authSessionService.isSessionActive(sid, userId))) {
      throw new AppError(httpStatus.UNAUTHORIZED, 'Session expired. Please log in again.');
    }

    // 3️⃣ User Not Found → 404 Not Found
    const isUserExist = await User.IsUserExistById(userId);

    if (!isUserExist) {
      throw new AppError(httpStatus.NOT_FOUND, 'User not found');
    }

    // Blocked users lose access immediately, not when their token expires.
    if (isUserExist.status === USER_STATUS.BLOCKED) {
      throw new AppError(httpStatus.FORBIDDEN, 'This account is blocked');
    }

    // ✅ Authorized → Proceed
    req.user = decodeData;
    next();
  });
};

export default auth;
