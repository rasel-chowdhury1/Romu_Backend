import { Types } from 'mongoose';
import { AuditEntityType } from './auditLog.constants';

export interface TAuditLog {
  adminId: Types.ObjectId | null;
  entityType: AuditEntityType;
  entityId: Types.ObjectId;
  action: string;
  // Name of the entity at the time of the change (D4): practice title,
  // category name or user display name, never an email. Null on older entries.
  entityName?: string | null;
  changes?: Record<string, unknown>;
  createdAt: Date;
}
