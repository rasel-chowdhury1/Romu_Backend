// `role` is transitional: admins move to the Admin model in the Admin phase.
export const USER_ROLE = {
  ADMIN: 'admin',
  USER: 'user'
} as const;

export const USER_STATUS = {
  ACTIVE: 'active',
  BLOCKED: 'blocked',
} as const;

export const LANGUAGES = ['en', 'lt'] as const;

export const ONBOARDING_GOALS = [
  'anxiety',
  'panic',
  'racing_thoughts',
  'anger_tension',
  'sleep',
  'breathwork',
  'browse',
] as const;

export const SOCIAL_PROVIDERS = ['apple', 'google'] as const;

// reminderDays is a bitmask: Mon=1, Tue=2, Wed=4, Thu=8, Fri=16, Sat=32, Sun=64.
export const DEFAULT_NOTIFICATION_PREFERENCES = {
  dailyReminder: true,
  reminderTime: '21:00',
  reminderDays: 31, // Mon–Fri
  streakReminders: true,
  newSessions: true,
  weeklyRecap: false,
  billing: true,
  productNews: false,
} as const;

// 'HH:mm', 24h
export const TIME_OF_DAY_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;
// 'YYYY-MM-DD'
export const LOCAL_DATE_REGEX = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export const Role = Object.values(USER_ROLE);

export type UserRole = (typeof USER_ROLE)[keyof typeof USER_ROLE];
export type UserStatus = (typeof USER_STATUS)[keyof typeof USER_STATUS];
export type Language = (typeof LANGUAGES)[number];
export type OnboardingGoal = (typeof ONBOARDING_GOALS)[number];
export type SocialProvider = (typeof SOCIAL_PROVIDERS)[number];
