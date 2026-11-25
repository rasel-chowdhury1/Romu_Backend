import { Types } from 'mongoose';
import { TBreathingPattern } from '../practice/practice.interface';
import { PracticeSessionStatus } from './practiceSession.constants';

export interface TPracticeSession {
  userId: Types.ObjectId;
  practiceId: Types.ObjectId;
  clientSessionId: string;
  status: PracticeSessionStatus;
  startedAt: Date;
  completedAt: Date | null;
  listenedSeconds: number;
  localDate: string | null; // 'YYYY-MM-DD' of completedAt in the user's timezone
  selectedMinutes?: number;
  cyclesCompleted?: number;
  pauseCount?: number;
  patternSnapshot?: TBreathingPattern;
  createdAt: Date;
  updatedAt: Date;
}
