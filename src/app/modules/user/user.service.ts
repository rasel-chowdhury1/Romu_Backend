import httpStatus from 'http-status'
import AppError from '../../error/AppError'
import { User } from './user.model'
import config from '../../config'
import { otpServices } from '../otp/otp.service'
import { generateOptAndExpireTime } from '../otp/otp.utils'
import { TPurposeType } from '../otp/otp.interface'
import { otpSendEmail, sendWelcomeEmail } from '../../utils/eamilNotifiacation'
import { createToken, TOKEN_PURPOSE, verifyToken } from '../../utils/tokenManage'
import { USER_ROLE, USER_STATUS } from './user.constants'
import { TUser, TUserCreate } from './user.interface'
import QueryBuilder from '../../builder/QueryBuilder'

export interface OTPVerifyAndCreateUserProps {
  otp: string
  token: string
}

const createUserToken = async (payload: Pick<TUserCreate, 'name' | 'email' | 'password'>) => {

  const { name, email, password } = payload

  // user exist check
  const userExist = await User.isUserExist(email)

  if (userExist) {
    throw new AppError(httpStatus.BAD_REQUEST, 'User already exist!!')
  }

  const { isExist, isExpireOtp } = await otpServices.checkOtpByEmail(
    email,
    'email-verification'
  )

  const { otp, expiredAt } = generateOptAndExpireTime()

  const otpPurpose: TPurposeType = 'email-verification'

  if (isExist && !isExpireOtp) {
    throw new AppError(httpStatus.BAD_REQUEST, 'otp-exist. Check your email.')
  } else if (isExist && isExpireOtp) {
    const otpUpdateData = {
      otp,
      expiredAt,
      status: 'pending',
    }

    await otpServices.updateOtpByEmail(email, otpPurpose, otpUpdateData)
  } else if (!isExist) {
    await otpServices.createOtp({
      name: 'Customer',
      sentTo: email,
      receiverType: 'email',
      purpose: otpPurpose,
      otp,
      expiredAt,
    })
  }

  // send email
  process.nextTick(async () => {
    await otpSendEmail({
      sentTo: email,
      subject: 'Your one time otp for email  verification',
      name: name || '',
      otp,
      expiredAt: expiredAt,
    })
  })

  // crete token
  // TODO(spec rewrite): the plaintext password travels inside this token.
  // Replace with the spec flow (create unverified user, then set email_verified_at).
  const createUserToken = createToken({
    payload: { name, email, password, purpose: TOKEN_PURPOSE.SIGNUP },
    access_secret: config.jwt_access_secret as string,
    expity_time: config.otp_token_expire_time as string | number,
  })

  return createUserToken
}

const otpVerifyAndCreateUser = async ({
  otp,
  token,
}: OTPVerifyAndCreateUserProps) => {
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

  const { name, email, password } = decodeData

  // Check OTP
  const isOtpMatch = await otpServices.otpMatch(
    email,
    'email-verification',
    otp
  )

  if (!isOtpMatch) {
    throw new AppError(httpStatus.BAD_REQUEST, 'OTP did not match')
  }

  // Update OTP status
  await otpServices.updateOtpByEmail(email, 'email-verification', {
    status: 'verified',
  })

  // Check if user exists
  const isExist = await User.isUserExist(email as string)

  if (isExist) {
    throw new AppError(
      httpStatus.FORBIDDEN,
      'User already exists with this email'
    )
  }

  const user = await User.create({
    name,
    email,
    password,
    role: USER_ROLE.USER,
    status: USER_STATUS.ACTIVE,
  })

  // 🔔 Send welcome email (do not block main flow)
  sendWelcomeEmail({
    sentTo: user.email,
    name: user.name || '',
  }).catch((err) => {
    console.error('Welcome email failed:', err);
  });

  // Generate access token
  const jwtPayload = {
    userId: user._id.toString(),
    name: user.name || '',
    email: user.email,
    role: user.role,
    phone: user.phone || '',
    status: user.status,
  }

  return createToken({
    payload: jwtPayload,
    access_secret: config.jwt_access_secret as string,
    expity_time: '5m',
  })
}

const updateUser = async (id: string, payload: Partial<TUser>) => {

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { role, email, status, isDeleted, password, ...rest } = payload;

  const isUserExist = await User.findById(id);

  if (!isUserExist) {
    throw new AppError(httpStatus.BAD_REQUEST, 'User not found');
  }

  const user = await User.findByIdAndUpdate(id, rest, { new: true });

  if (!user) {
    throw new AppError(httpStatus.BAD_REQUEST, 'User updating failed');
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

  const user = await User.findByIdAndUpdate(id, { status }, { new: true });

  return user;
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
    .search(['name', 'email', 'phone'])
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
