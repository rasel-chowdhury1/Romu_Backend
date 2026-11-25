import { model, Schema } from 'mongoose';
import { TAuditLog } from './auditLog.interface';
import { AUDIT_ENTITY_TYPES } from './auditLog.constants';

const auditLogSchema = new Schema<TAuditLog>(
  {
    // Set to null when the admin is deleted.
    adminId: { type: Schema.Types.ObjectId, ref: 'Admin', default: null },
    entityType: { type: String, enum: AUDIT_ENTITY_TYPES, required: true },
    // No ref: logs outlive the entity they describe.
    entityId: { type: Schema.Types.ObjectId, required: true },
    action: { type: String, required: true, trim: true },
    // Before/after of the changed fields
    changes: { type: Schema.Types.Mixed },
  },
  { collection: 'audit_logs', timestamps: { createdAt: true, updatedAt: false } },
);

// Overview "Recently updated"
auditLogSchema.index({ entityType: 1, createdAt: -1 });

export const AuditLog = model<TAuditLog>('AuditLog', auditLogSchema);
