import { z } from 'zod';
import { AUDIT_ENTITY_TYPES } from '../auditLog/auditLog.constants';
import { ADMIN_AUDIT_MAX_IDS, ADMIN_AUDIT_MAX_LIMIT } from './adminAuditLog.constants';

const OBJECT_ID = /^[0-9a-fA-F]{24}$/;

// "id1,id2,…": 1–20 ObjectIds.
export const parseIds = (value: string) => value.split(',').map((id) => id.trim());

const entityIds = z
  .string()
  .trim()
  .refine((v) => parseIds(v).every((id) => OBJECT_ID.test(id)), { message: 'Invalid id' })
  .refine((v) => parseIds(v).length <= ADMIN_AUDIT_MAX_IDS, {
    message: `At most ${ADMIN_AUDIT_MAX_IDS} ids`,
  });

// Strict: anything not listed (projections, filters on other fields, operator
// objects) is a 400. `latest` needs `entityId`, which keeps it bounded.
const listSchema = z.object({
  query: z
    .object({
      entityType: z.enum(AUDIT_ENTITY_TYPES).optional(),
      entityId: entityIds.optional(),
      latest: z.enum(['true', 'false']).optional(),
      page: z.coerce.number().int().min(1).max(10_000).optional(),
      limit: z.coerce.number().int().min(1).max(ADMIN_AUDIT_MAX_LIMIT).optional(),
    })
    .strict()
    .refine((q) => q.latest === undefined || q.entityId !== undefined, {
      message: 'latest needs entityId',
      path: ['latest'],
    }),
});

export const adminAuditLogValidation = {
  listSchema,
};
