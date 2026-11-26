import { model, Schema } from 'mongoose';
import { TJobLock } from './jobLock.interface';

// One document per scheduled run: `_id` = `<job>:<scheduled minute>`. The
// unique `_id` means only one instance can claim a run; TTL removes old runs.
const jobLockSchema = new Schema<TJobLock>(
  {
    _id: { type: String, required: true },
    job: { type: String, required: true },
    owner: { type: String, required: true },
    lockedAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
  },
  { collection: 'job_locks', versionKey: false },
);

jobLockSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const JobLock = model<TJobLock>('JobLock', jobLockSchema);
