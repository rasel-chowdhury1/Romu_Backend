import { Types } from 'mongoose';
import { AuditEntityType } from './auditLog.constants';

export interface TAuditLog {
  adminId: Types.ObjectId | null;
  entityType: AuditEntityType;
  entityId: Types.ObjectId;
  action: string;
  changes?: Record<string, unknown>;
  createdAt: Date;
}
