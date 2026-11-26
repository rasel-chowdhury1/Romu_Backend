import { z } from 'zod';
import { Types } from 'mongoose';

const objectId = z.string().refine((v) => Types.ObjectId.isValid(v), { message: 'Invalid id' });
const clientSessionId = z.string().uuid({ message: 'clientSessionId must be a UUID' });
const isoDate = z.string().datetime({ offset: true, message: 'Must be an ISO 8601 date-time' });
const seconds = z.number().int().min(0).max(24 * 60 * 60);

const sessionParams = z.object({ clientSessionId });

const startSchema = z.object({
  body: z.object({
    clientSessionId,
    practiceId: objectId,
    // Breathing only: 1, 3 or 5 (checked against the practice type in the service)
    selectedMinutes: z.number().int().optional(),
    // Offline sessions: when the session really started
    startedAt: isoDate.optional(),
  }),
});

const progressSchema = z.object({
  params: sessionParams,
  body: z.object({ listenedSeconds: seconds }),
});

const completeSchema = z.object({
  params: sessionParams,
  body: z.object({
    listenedSeconds: seconds.optional(), // meditation
    cyclesCompleted: z.number().int().min(0).max(10_000).optional(), // breathing
    pauseCount: z.number().int().min(0).max(10_000).optional(), // breathing
    completedAt: isoDate.optional(), // offline sync
  }),
});

export const practiceSessionValidation = {
  startSchema,
  progressSchema,
  completeSchema,
};
