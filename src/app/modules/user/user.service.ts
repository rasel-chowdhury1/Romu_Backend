import httpStatus from 'http-status'
import AppError from '../../error/AppError'
import { User } from './user.model'
import config from '../../config'
import { otpServices } from '../otp/otp.service'
import { otpSendEmail, sendWelcomeEmail } from '../../utils/eamilNotifiacation'
import { createToken, TOKEN_PURPOSE, verifyToken } from '../../utils/tokenManage'
import { USER_STATUS, UserStatus } from './user.constants'
import { logger } from '../../utils/logger'
import { subscriptionService } from '../subscription/subscription.service'
import { auditLogService } from '../auditLog/auditLog.service'
import { AUDIT_ACTION } from '../auditLog/auditLog.constants'
import { TUserCreate } from './user.interface'
import mongoose, { Types } from 'mongoose'
import { Language, OnboardingGoal } from './user.constants'
import { deleteMedia, toPublicMediaUrl } from '../../storage'
import { Favorite } from '../favorite/favorite.model'
import { PracticeSession } from '../practiceSession/practiceSession.model'
import { VerificationCode } from '../verificationCode/verificationCode.model'
import { UserDevice } from '../userDevice/userDevice.model'
import { AuthSession } from '../authSession/authSession.model'
import { Subscription } from '../subscription/subscription.model'
import { Payment } from '../payment/payment.model'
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
// `language` comes from the Accept-Language header (initial app language).
const createUserToken = async (
  payload: Pick<TUserCreate, 'name' | 'email' | 'password'>,
  { language }: { language?: Language } = {},
) => {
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
    if (language) pending!.language = language
    await pending!.save()
  } else {
    user = await User.create({
      name,
      email,
      password,
      status: USER_STATUS.ACTIVE,
      ...(language && { language }),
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
    logger.error(`Welcome email failed: ${(err as Error).message}`);
  });

  const { accessToken, refreshToken, deviceId } = await authSessionService.createSession(
    user,
    context,
  )

  return { user, accessToken, refreshToken, deviceId }
}

// Fields a user may change on their own profile.
// avatarUrl is not here: it holds a storage key set only by the avatar
// upload, never from the request body (deletion uses it as a key).
const SELF_EDITABLE_FIELDS = [
  'name',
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

// Admin Users modal: Block / unblock. ⚛ Blocking signs the user out
// everywhere; billing is untouched. Audited as user_blocked/user_unblocked.
const updateUserStatus = async (
  id: string,
  status: UserStatus,
  adminId: string | null = null,
) => {
  return mongoose.connection.transaction(async (session) => {
    const user = await User.findById(id).session(session)
    if (!user) {
      throw new AppError(httpStatus.NOT_FOUND, 'User not found')
    }
    if (user.status === status) return user

    const before = user.status
    user.status = status
    user.blockedAt = status === USER_STATUS.BLOCKED ? new Date() : null
    await user.save({ session })

    if (status === USER_STATUS.BLOCKED) {
      await authSessionService.revokeAllSessions(user._id, { session })
    }

    await auditLogService.record(
      adminId,
      {
        entityType: 'user',
        entityId: user._id,
        action: status === USER_STATUS.BLOCKED ? AUDIT_ACTION.USER_BLOCKED : AUDIT_ACTION.USER_UNBLOCKED,
        // name: display-name snapshot (D4), never the email
        changes: { status: { from: before, to: status }, name: user.name ?? null },
      },
      session,
    )

    return user
  })
}

const setOnboardingGoal = async (userId: string, goal: OnboardingGoal) => {
  const user = await User.findByIdAndUpdate(
    userId,
    { onboardingGoal: goal },
    { new: true, runValidators: true },
  )
  if (!user) {
    throw new AppError(httpStatus.NOT_FOUND, 'User not found')
  }
  return user
}

// ⚛ Hard delete (SPEC: GDPR). Removes everything that belongs to the user;
// subscriptions and payments are kept with userId = null (tax records).
// Used by DELETE /users/me, DELETE /admin/users/:id and the unverified-user
// cleanup job. With onlyIfUnverified, a user who verified in the meantime is
// skipped (returns false) instead of deleted. With adminId (Studio delete),
// a user_deleted audit entry commits with the delete.
const deleteAccount = async (
  userId: string | Types.ObjectId,
  { onlyIfUnverified = false, adminId }: { onlyIfUnverified?: boolean; adminId?: string } = {},
) => {
  let deleted = false

  const avatarUrl = await mongoose.connection.transaction(async (session) => {
    deleted = false
    const user = await User.findById(userId).session(session)
    if (!user) {
      throw new AppError(httpStatus.NOT_FOUND, 'User not found')
    }
    if (onlyIfUnverified && user.emailVerifiedAt) {
      return undefined
    }

    const byUser = { userId: user._id }
    const opts = { session }
    // Sequential: operations in one transaction must not run in parallel.
    await Favorite.deleteMany(byUser, opts)
    await PracticeSession.deleteMany(byUser, opts)
    await VerificationCode.deleteMany(byUser, opts)
    await UserDevice.deleteMany(byUser, opts)
    await AuthSession.deleteMany(byUser, opts)
    await Subscription.updateMany(byUser, { userId: null }, opts)
    await Payment.updateMany(byUser, { userId: null }, opts)
    if (adminId) {
      // name: display-name snapshot (D4), never the email
      await auditLogService.record(
        adminId,
        {
          entityType: 'user',
          entityId: user._id,
          action: AUDIT_ACTION.USER_DELETED,
          changes: { name: user.name ?? null },
        },
        session,
      )
    }
    await User.deleteOne({ _id: user._id }, opts)

    deleted = true
    return user.avatarUrl
  })

  // Files can't be part of the transaction; remove after commit.
  await deleteMedia(avatarUrl)
  return deleted
}

const STORE_NAMES = { apple: 'the App Store', google: 'Google Play' } as const

// DELETE /users/me. Deleting the account doesn't touch the store
// subscription (we can't cancel it): if one is still renewing, say so, as
// the design's delete sheet does.
const deleteOwnAccount = async (userId: string) => {
  const live = await subscriptionService.getActiveSummary(userId)
  await deleteAccount(userId)

  if (!live?.autoRenew) return { subscription: null, warning: null }
  return {
    subscription: { store: live.store, plan: live.plan, renewsAt: live.renewsAt, manageUrl: live.manageUrl },
    warning:
      `Your subscription is billed by ${live.store === 'apple' ? 'Apple' : 'Google'}. Deleting the account ` +
      `does not cancel it: cancel it in ${STORE_NAMES[live.store]} to stop future charges.`,
  }
}

const getMyProfile  = async (userId: string) => {
  const result = await User.findById(userId).lean();
  return result && { ...result, avatarUrl: toPublicMediaUrl(result.avatarUrl) }
}

export const userService = {
  createUserToken,
  otpVerifyAndCreateUser,
  updateUser,
  updateUserStatus,
  setOnboardingGoal,
  deleteAccount,
  deleteOwnAccount,
  getMyProfile,
}
