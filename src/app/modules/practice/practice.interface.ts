import { Types } from 'mongoose';
import { MeditationStyle, PracticeStatus, PracticeType } from './practice.constants';

export interface TMeditationDetails {
  categoryId: Types.ObjectId;
  narratorName?: string;
  style: MeditationStyle;
  audioUrl?: string;
  audioFileName?: string;
  audioSizeBytes?: number;
  audioCodec?: string;
  audioBitrateKbps?: number;
  durationSeconds?: number;
}

export interface TBreathingPattern {
  inhaleSec: number;
  holdInSec: number;
  exhaleSec: number;
  holdOutSec: number; // 0 = skip phase
}

export interface TBreathingDetails extends TBreathingPattern {
  subtitle?: string;
  // The icon itself is the practice's imageUrl; these describe it.
  iconFileName?: string | null;
  iconSizeBytes?: number | null;
  iconWidth?: number | null;
  iconHeight?: number | null;
}

export interface TPractice {
  type: PracticeType;
  title: string;
  description: string;
  imageUrl: string;
  status: PracticeStatus;
  isFeatured: boolean;
  isRecommended: boolean;
  playCount: number;
  publishedAt: Date | null;
  createdBy: Types.ObjectId | null;
  updatedBy: Types.ObjectId | null;
  deletedAt: Date | null;
  meditation?: TMeditationDetails;
  breathing?: TBreathingDetails;
  createdAt: Date;
  updatedAt: Date;
}
