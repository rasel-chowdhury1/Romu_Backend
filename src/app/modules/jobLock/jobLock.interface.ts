export interface TJobLock {
  _id: string;
  job: string;
  owner: string;
  lockedAt: Date;
  expiresAt: Date;
}
