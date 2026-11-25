import httpStatus from 'http-status'
import AppError from '../../error/AppError'
import { User } from './user.model'
import config from '../../config'
import { otpServices } from '../otp/otp.service'
import { otpSendEmail, sendWelcomeEmail } from '../../utils/eamilNotifiacation'
import { createToken, TOKEN_PURPOSE, verifyToken } from '../../utils/tokenManage'
import { USER_ROLE, USER_STATUS } from './user.constants'
import { TUserCreate } from './user.interface'
import QueryBuilder from '../../builder/QueryBuilder'
import mongoose from 'mongoose'
import { VERIFICATION_PURPOSE } from '../verificationCode/verificationCode.constants'
import { authSessionService } from '../authSession/authSession.service'
import { TClientContext } from '../authSession/authSession.interface'

export interface OTPVerifyAndCreateUserProps {
  otp: string
  token: string
}

// Signup step 1: create (or refresh) an unverified user and email a code.
// The returned token identifies the user for the verify step; it carries no
// password.
const createUserToken = async (payload: Pick<TUserCreate, 'name' | 'email' | 'password'>) => {
  const { name, email, password } = payload

  let user = await User.isUserExist(email)

  if (user?.emailVerifiedAt) {
    throw new AppError(httpStatus.BAD_REQUEST, 'User already exist!!')
  }

  if (user) {
    // Unverified: signing up again updates the pending account.
    const pending = await User.findById(user._id)
    pending!.name = name ?? pending!.name
    pending!.password = password
    await pending!.save()
  } else {
    user = await User.create({
      name,
      email,
      password,
      role: USER_ROLE.USER,
      status: USER_STATUS.ACTIVE,
    })
  }

  const { code, expiresAt } = await otpServices.issueCode({
    userId: user._id,
    purpose: VERIFICATION_PURPOSE.EMAIL_VERIFY,
  })

  process.nextTick(async () => {
    await otpSendEmail({
      sentTo: user!.email,
      subject: 'Your one time otp for email  verification',
      name: name || '',
      otp: code,
      expiredAt: expiresAt.toISOString(),
    })
  })

  return createToken({
    payload: {
      userId: user._id.toString(),
      email: user.email,
      purpose: TOKEN_PURPOSE.SIGNUP,
    },
    access_secret: config.jwt_access_secret as string,
    expity_time: config.otp_token_expire_time as string | number,
  })
}

// Signup step 2: check the code, mark the email verified, start a session.
const otpVerifyAndCreateUser = async ({
  otp,
  token,
  context = {},
}: OTPVerifyAndCreateUserProps & { context?: TClientContext }) => {
  if (!token) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Token not found')
  }

  const decodeData = verifyToken({
    token,
    access_secret: config.jwt_access_secret as string,
  })

  if (!decodeData || decodeData.purpose !== TOKEN_PURPOSE.SIGNUP) {
    throw new AppError(httpStatus.BAD_REQUEST, 'You are not authorised')
  }

  const user = await User.findById(decodeData.userId)

  if (!user) {
    throw new AppError(httpStatus.BAD_REQUEST, 'User not found')
  }

  if (user.emailVerifiedAt) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Email is already verified')
  }

  const verified = await otpServices.verifyCode({
    userId: user._id,
    purpose: VERIFICATION_PURPOSE.EMAIL_VERIFY,
    code: otp,
  })

  const consumed = await otpServices.consumeCode({
    codeId: verified._id,
    userId: user._id,
    purpose: VERIFICATION_PURPOSE.EMAIL_VERIFY,
  })

  if (!consumed) {
    throw new AppError(httpStatus.BAD_REQUEST, 'Code already used')
  }

  user.emailVerifiedAt = new Date()
  await user.save()

  // 🔔 Send welcome email (do not block main flow)
  sendWelcomeEmail({
    sentTo: user.email,
    name: user.name || '',
  }).catch((err) => {
    console.error('Welcome email failed:', err);
  });

  const { accessToken, refreshToken, deviceId } = await authSessionService.createSession(
    user,
    context,
  )

  return { user, accessToken, refreshToken, deviceId }
}

// Fields a user may change on their own profile.
const SELF_EDITABLE_FIELDS = [
  'name',
  'avatarUrl',
  'language',
  'timezone',
  'country',
  'onboardingGoal',
] as const

const updateUser = async (id: string, payload: Record<string, unknown>) => {
  const update: Record<string, unknown> = {}
  for (const field of SELF_EDITABLE_FIELDS) {
    if (payload[field] !== undefined) update[field] = payload[field]
  }

  const user = await User.findByIdAndUpdate(id, update, {
    new: true,
    runValidators: true,
  });

  if (!user) {
    throw new AppError(httpStatus.BAD_REQUEST, 'User not found');
  }

  return user;
};

const updateUserStatus = async (id: string, status: 'active' | 'blocked') => {

  if (!id) {
    throw new AppError(httpStatus.BAD_REQUEST, 'User not found');
  }

  if(status !== 'active' && status !== 'blocked'){
    throw new AppError(httpStatus.BAD_REQUEST, 'Status not found');
  }

  // ⚛ Blocking signs the user out everywhere; billing is untouched.
  return mongoose.connection.transaction(async (session) => {
    const user = await User.findByIdAndUpdate(
      id,
      { status, blockedAt: status === USER_STATUS.BLOCKED ? new Date() : null },
      { new: true, session },
    );

    if (!user) {
      throw new AppError(httpStatus.NOT_FOUND, 'User not found');
    }

    if (status === USER_STATUS.BLOCKED) {
      await authSessionService.revokeAllSessions(user._id, { session });
    }

    return user;
  });
}

const deleteUser = async (id: string) => {
  const user = await User.findByIdAndDelete(id);
  return user;
};

const getMyProfile  = async (userId: string) => {
  const result = await User.findById(userId).lean();
  return result
}

const getAllUsers = async (query: Record<string, unknown>) => {
  const userQuery = new QueryBuilder(
    User.find({ role: USER_ROLE.USER }),
    query
  )
    .search(['name', 'email'])
    .filter()
    .sort()
    .paginate()
    .fields();

  const result = await userQuery.modelQuery;
  const meta = await userQuery.countTotal();

  return { meta, result };
};

export const userService = {
  createUserToken,
  otpVerifyAndCreateUser,
  updateUser,
  updateUserStatus,
  deleteUser,
  getMyProfile,
  getAllUsers,
}
