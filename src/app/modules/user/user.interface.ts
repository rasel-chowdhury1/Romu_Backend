import { HydratedDocument, Model, Types } from 'mongoose';
import {
  Language,
  OnboardingGoal,
  SocialProvider,
  UserStatus,
} from './user.constants';

export interface TSocialAccount {
  provider: SocialProvider;
  providerUserId: string;
  providerEmail?: string;
}

export interface TNotificationPreferences {
  dailyReminder: boolean;
  reminderTime: string; // 'HH:mm'
  reminderDays: number; // bitmask Mon=1 … Sun=64
  streakReminders: boolean;
  newSessions: boolean;
  weeklyRecap: boolean;
  billing: boolean;
  productNews: boolean;
}

export interface TUserStats {
  currentStreak: number;
  bestStreak: number;
  lastPracticeDate: string | null; // 'YYYY-MM-DD'
  totalSessions: number;
  totalSeconds: number;
}

export interface TUserCreate {
  name?: string;
  email: string;
  password?: string;
  emailVerifiedAt?: Date | null;
  avatarUrl?: string;
  language?: Language;
  timezone?: string;
  country?: string;
  onboardingGoal?: OnboardingGoal;
  status?: UserStatus;
  blockedAt?: Date | null;
  lastActiveAt?: Date;
  appAccountToken?: string;
  socialAccounts?: TSocialAccount[];
  notificationPreferences?: TNotificationPreferences;
  stats?: TUserStats;
}

export interface TUser extends TUserCreate {
  _id: Types.ObjectId;
  status: UserStatus;
  emailVerifiedAt: Date | null;
  language: Language;
  timezone: string;
  notificationPreferences: TNotificationPreferences;
  stats: TUserStats;
  createdAt: Date;
  updatedAt: Date;
}

// The lookups return documents (with +password), not lean objects.
export interface UserModel extends Model<TUser> {
  isUserExist(email: string): Promise<HydratedDocument<TUser> | null>;

  isUserActive(email: string): Promise<HydratedDocument<TUser> | null>;

  IsUserExistById(id: string): Promise<HydratedDocument<TUser> | null>;

  isPasswordMatched(
    plainTextPassword: string,
    hashedPassword: string,
  ): Promise<boolean>;
}
