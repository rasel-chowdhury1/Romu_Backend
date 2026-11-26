export const PRACTICE_SESSION_STATUS = {
  STARTED: 'started',
  COMPLETED: 'completed',
  ABANDONED: 'abandoned',
} as const;

// Breathing session lengths: the one shared list (practice.constants), also
// used by the practice detail response.
export { BREATHING_LENGTH_MINUTES as BREATHING_SESSION_MINUTES } from '../practice/practice.constants';

export type PracticeSessionStatus =
  (typeof PRACTICE_SESSION_STATUS)[keyof typeof PRACTICE_SESSION_STATUS];
