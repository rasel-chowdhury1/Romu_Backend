import { model, Schema } from 'mongoose';
import { TVerificationCode } from './verificationCode.interface';
import {
  MAX_VERIFICATION_ATTEMPTS,
  VERIFICATION_CODE_TTL_SECONDS,
  VERIFICATION_PURPOSE,
} from './verificationCode.constants';

const verificationCodeSchema = new Schema<TVerificationCode>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    purpose: {
      type: String,
      enum: Object.values(VERIFICATION_PURPOSE),
      required: true,
    },
    // The new address for email_change; the code is sent there.
    targetEmail: { type: String, lowercase: true, trim: true },
    // Hash of the 6-digit code; the plain code is never stored.
    codeHash: { type: String, required: true },
    attempts: { type: Number, default: 0, min: 0, max: MAX_VERIFICATION_ATTEMPTS },
    expiresAt: { type: Date, required: true },
    consumedAt: { type: Date, default: null },
    sentAt: { type: Date, required: true, default: () => new Date() },
  },
  {
    collection: 'verification_codes',
    timestamps: { createdAt: true, updatedAt: false },
  },
);

verificationCodeSchema.pre('validate', function (next) {
  const isEmailChange = this.purpose === VERIFICATION_PURPOSE.EMAIL_CHANGE;
  if (isEmailChange && !this.targetEmail) {
    this.invalidate('targetEmail', 'targetEmail is required for email_change');
  }
  if (!isEmailChange && this.targetEmail) {
    this.invalidate('targetEmail', 'targetEmail is only allowed for email_change');
  }
  next();
});

verificationCodeSchema.index({ userId: 1, purpose: 1, sentAt: -1 });
verificationCodeSchema.index(
  { expiresAt: 1 },
  { expireAfterSeconds: VERIFICATION_CODE_TTL_SECONDS },
);

export const VerificationCode = model<TVerificationCode>(
  'VerificationCode',
  verificationCodeSchema,
);
