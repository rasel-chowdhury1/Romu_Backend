import bcrypt from 'bcrypt';
import { model, Schema } from 'mongoose';
import config from '../../config';
import {
  TNotificationPreferences,
  TSocialAccount,
  TUser,
  TUserStats,
  UserModel,
} from './user.interface';
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  LANGUAGES,
  LOCAL_DATE_REGEX,
  ONBOARDING_GOALS,
  SOCIAL_PROVIDERS,
  TIME_OF_DAY_REGEX,
  USER_STATUS,
} from './user.constants';

const socialAccountSchema = new Schema<TSocialAccount>(
  {
    provider: { type: String, enum: SOCIAL_PROVIDERS, required: true },
    providerUserId: { type: String, required: true, trim: true },
    providerEmail: { type: String, lowercase: true, trim: true },
  },
  { _id: false },
);

const d = DEFAULT_NOTIFICATION_PREFERENCES;
const notificationPreferencesSchema = new Schema<TNotificationPreferences>(
  {
    dailyReminder: { type: Boolean, default: d.dailyReminder },
    reminderTime: { type: String, default: d.reminderTime, match: TIME_OF_DAY_REGEX },
    reminderDays: { type: Number, default: d.reminderDays, min: 0, max: 127 },
    streakReminders: { type: Boolean, default: d.streakReminders },
    newSessions: { type: Boolean, default: d.newSessions },
    weeklyRecap: { type: Boolean, default: d.weeklyRecap },
    billing: { type: Boolean, default: d.billing },
    productNews: { type: Boolean, default: d.productNews },
  },
  { _id: false },
);

const userStatsSchema = new Schema<TUserStats>(
  {
    currentStreak: { type: Number, default: 0, min: 0 },
    bestStreak: { type: Number, default: 0, min: 0 },
    lastPracticeDate: { type: String, default: null, match: LOCAL_DATE_REGEX },
    totalSessions: { type: Number, default: 0, min: 0 },
    totalSeconds: { type: Number, default: 0, min: 0 },
  },
  { _id: false },
);

const userSchema = new Schema<TUser, UserModel>(
  {
    name: { type: String, default: '', trim: true, maxlength: 100 },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    // bcrypt hash. Unset for Apple/Google-only accounts.
    password: { type: String, select: false },
    emailVerifiedAt: { type: Date, default: null },
    avatarUrl: { type: String, default: '' },
    language: { type: String, enum: LANGUAGES, default: 'en' },
    timezone: { type: String, default: 'UTC', maxlength: 64 },
    country: { type: String, uppercase: true, trim: true, minlength: 2, maxlength: 2 },
    onboardingGoal: { type: String, enum: ONBOARDING_GOALS },
    status: {
      type: String,
      enum: Object.values(USER_STATUS),
      default: USER_STATUS.ACTIVE,
    },
    blockedAt: { type: Date, default: null },
    lastActiveAt: { type: Date },
    // UUID the app sets as Apple appAccountToken / Google
    // obfuscatedExternalAccountId on purchase; links store purchases to the
    // user. Created on first GET /app/billing/config.
    appAccountToken: { type: String, lowercase: true, trim: true },
    socialAccounts: { type: [socialAccountSchema], default: [] },
    notificationPreferences: {
      type: notificationPreferencesSchema,
      default: () => ({}),
    },
    stats: { type: userStatsSchema, default: () => ({}) },
  },
  {
    collection: 'users',
    timestamps: true,
    toJSON: {
      virtuals: true,
    },
  },
);

userSchema.index(
  { 'socialAccounts.provider': 1, 'socialAccounts.providerUserId': 1 },
  {
    unique: true,
    partialFilterExpression: { 'socialAccounts.providerUserId': { $exists: true } },
  },
);
userSchema.index({ createdAt: -1 });
userSchema.index(
  { appAccountToken: 1 },
  { unique: true, partialFilterExpression: { appAccountToken: { $type: 'string' } } },
);
// Cleanup job for unverified users older than 48h.
userSchema.index({ emailVerifiedAt: 1, createdAt: 1 });

userSchema.pre('save', async function (next) {
  if (this.isModified('password') && this.password) {
    this.password = await bcrypt.hash(
      this.password,
      Number(config.bcrypt_salt_rounds),
    );
  }
  next();
});

userSchema.methods.toJSON = function () {
  const user = this.toObject();
  delete user.password;
  return user;
};

userSchema.statics.isUserExist = async function (email: string) {
  return await User.findOne({ email: email?.toLowerCase().trim() }).select('+password');
};

userSchema.statics.isUserActive = async function (email: string) {
  return await User.findOne({
    email: email?.toLowerCase().trim(),
    status: USER_STATUS.ACTIVE,
  }).select('+password');
};

userSchema.statics.IsUserExistById = async function (id: string) {
  return await User.findById(id).select('+password');
};

userSchema.statics.isPasswordMatched = async function (
  plainTextPassword: string,
  hashedPassword: string,
) {
  return await bcrypt.compare(plainTextPassword, hashedPassword);
};

export const User = model<TUser, UserModel>('User', userSchema);
