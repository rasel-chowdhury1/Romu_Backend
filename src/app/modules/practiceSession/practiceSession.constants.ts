export const PRACTICE_SESSION_STATUS = {
  STARTED: 'started',
  COMPLETED: 'completed',
  ABANDONED: 'abandoned',
} as const;

// Breathing session lengths offered in the app
export const BREATHING_SESSION_MINUTES = [1, 3, 5] as const;

export type PracticeSessionStatus =
  (typeof PRACTICE_SESSION_STATUS)[keyof typeof PRACTICE_SESSION_STATUS];
