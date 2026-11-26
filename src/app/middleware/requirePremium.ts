import httpStatus from 'http-status';
import AppError from '../error/AppError';
import catchAsync from '../utils/catchAsync';
import config from '../config';
import { USER_ROLE } from '../modules/user/user.constants';
import { subscriptionService } from '../modules/subscription/subscription.service';

// Use after auth(). Does nothing until ENFORCE_PREMIUM=true: SPEC §10
// ("free vs premium") is open and billing isn't built yet. Admins pass.
const requirePremium = catchAsync(async (req, res, next) => {
  if (!config.enforce_premium || req.user?.role === USER_ROLE.ADMIN) {
    return next();
  }

  if (!(await subscriptionService.isPremium(req.user.userId))) {
    throw new AppError(httpStatus.FORBIDDEN, 'A Romù subscription is required');
  }

  next();
});

export default requirePremium;
