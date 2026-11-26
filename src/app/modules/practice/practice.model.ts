import { model, Schema } from 'mongoose';
import {
  TBreathingDetails,
  TMeditationDetails,
  TPractice,
} from './practice.interface';
import {
  BREATHING_SUBTITLE_MAX,
  MEDITATION_STYLES,
  NARRATOR_NAME_MAX,
  PRACTICE_DESCRIPTION_MAX,
  PRACTICE_STATUS,
  PRACTICE_TITLE_MAX,
  PRACTICE_TYPE,
} from './practice.constants';

const integer = {
  validator: (v: number | null | undefined) => v == null || Number.isInteger(v),
  message: '{PATH} must be an integer',
};

const meditationSchema = new Schema<TMeditationDetails>(
  {
    categoryId: { type: Schema.Types.ObjectId, ref: 'Category', required: true },
    narratorName: { type: String, trim: true, maxlength: NARRATOR_NAME_MAX },
    style: { type: String, enum: MEDITATION_STYLES, required: true },
    audioUrl: { type: String },
    audioFileName: { type: String },
    audioSizeBytes: { type: Number, min: 0, validate: integer },
    audioCodec: { type: String },
    audioBitrateKbps: { type: Number, min: 0, validate: integer },
    // Read from the file on upload
    durationSeconds: { type: Number, min: 0, validate: integer },
  },
  { _id: false },
);

const breathingSchema = new Schema<TBreathingDetails>(
  {
    subtitle: { type: String, trim: true, maxlength: BREATHING_SUBTITLE_MAX },
    inhaleSec: { type: Number, required: true, min: 1, validate: integer },
    holdInSec: { type: Number, default: 0, min: 0, validate: integer },
    exhaleSec: { type: Number, required: true, min: 1, validate: integer },
    holdOutSec: { type: Number, default: 0, min: 0, validate: integer },
    // Icon file info (the icon is the practice's imageUrl)
    iconFileName: { type: String, default: null },
    iconSizeBytes: { type: Number, default: null, min: 0 },
    iconWidth: { type: Number, default: null, min: 0 },
    iconHeight: { type: Number, default: null, min: 0 },
  },
  { _id: false },
);

const practiceSchema = new Schema<TPractice>(
  {
    type: {
      type: String,
      enum: Object.values(PRACTICE_TYPE),
      required: true,
      immutable: true,
    },
    title: { type: String, required: true, trim: true, maxlength: PRACTICE_TITLE_MAX },
    description: {
      type: String,
      default: '',
      trim: true,
      maxlength: PRACTICE_DESCRIPTION_MAX,
    },
    // Meditation cover or breathing icon
    imageUrl: { type: String, default: '' },
    status: {
      type: String,
      enum: Object.values(PRACTICE_STATUS),
      default: PRACTICE_STATUS.DRAFT,
    },
    isFeatured: { type: Boolean, default: false },
    isRecommended: { type: Boolean, default: false },
    playCount: { type: Number, default: 0, min: 0 },
    publishedAt: { type: Date, default: null },
    createdBy: { type: Schema.Types.ObjectId, ref: 'Admin', default: null },
    updatedBy: { type: Schema.Types.ObjectId, ref: 'Admin', default: null },
    deletedAt: { type: Date, default: null },
    meditation: { type: meditationSchema },
    breathing: { type: breathingSchema },
  },
  { collection: 'practices', timestamps: true },
);

// Exactly the detail subdocument that matches `type`.
practiceSchema.pre('validate', function (next) {
  if (this.type === PRACTICE_TYPE.MEDITATION) {
    if (!this.meditation) this.invalidate('meditation', 'meditation details are required');
    if (this.breathing) this.invalidate('breathing', 'breathing details are not allowed on a meditation');
  } else if (this.type === PRACTICE_TYPE.BREATHING) {
    if (!this.breathing) this.invalidate('breathing', 'breathing details are required');
    if (this.meditation) this.invalidate('meditation', 'meditation details are not allowed on a breathing exercise');
  }
  next();
});

// Only one practice (across both types) can be featured.
practiceSchema.index(
  { isFeatured: 1 },
  { unique: true, partialFilterExpression: { isFeatured: true } },
);
// Home and Breathwork lists
practiceSchema.index({ type: 1, status: 1, isRecommended: 1 });
// Popular Practices
practiceSchema.index(
  { playCount: -1 },
  { partialFilterExpression: { status: PRACTICE_STATUS.PUBLISHED } },
);
// Sessions in a category, newest first
practiceSchema.index({ 'meditation.categoryId': 1, publishedAt: -1 });

export const Practice = model<TPractice>('Practice', practiceSchema);
