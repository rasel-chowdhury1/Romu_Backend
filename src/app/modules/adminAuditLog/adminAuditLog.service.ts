import { PipelineStage, Types } from 'mongoose';
import { AuditLog } from '../auditLog/auditLog.model';
import { AuditEntityType } from '../auditLog/auditLog.constants';
import { Admin } from '../admin/admin.model';
import { Practice } from '../practice/practice.model';
import { Category } from '../category/category.model';
import { User } from '../user/user.model';
import { ADMIN_AUDIT_DEFAULT_LIMIT } from './adminAuditLog.constants';
import { parseIds } from './adminAuditLog.validation';
import { AuditLogDoc, LookupMaps, toAuditLogItem } from './adminAuditLog.serializer';

type ListQuery = {
  entityType?: AuditEntityType;
  entityId?: string;
  latest?: 'true' | 'false';
  page?: number | string;
  limit?: number | string;
};

const NEWEST_FIRST = { createdAt: -1, _id: -1 } as const;

const idsOf = (logs: AuditLogDoc[], type: AuditEntityType) => [
  ...new Set(logs.filter((l) => l.entityType === type).map((l) => String(l.entityId))),
];

// One query per collection for the whole page (no N+1). Users: name only,
// the email is never read.
const lookups = async (logs: AuditLogDoc[]): Promise<LookupMaps> => {
  const adminIds = [...new Set(logs.filter((l) => l.adminId).map((l) => String(l.adminId)))];
  const practiceIds = idsOf(logs, 'practice');
  const categoryIds = idsOf(logs, 'category');
  const userIds = idsOf(logs, 'user');

  const [admins, practices, categories, users] = await Promise.all([
    adminIds.length ? Admin.find({ _id: { $in: adminIds } }).select('name').lean() : [],
    // Soft-deleted practices included: they keep their title.
    practiceIds.length ? Practice.find({ _id: { $in: practiceIds } }).select('title type deletedAt').lean() : [],
    categoryIds.length ? Category.find({ _id: { $in: categoryIds } }).select('name').lean() : [],
    userIds.length ? User.find({ _id: { $in: userIds } }).select('name').lean() : [],
  ]);

  return {
    admins: new Map(admins.map((a) => [String(a._id), { name: a.name }])),
    practices: new Map(
      practices.map((p) => [String(p._id), { title: p.title, type: p.type, deleted: Boolean(p.deletedAt) }]),
    ),
    categories: new Map(categories.map((c) => [String(c._id), { name: c.name }])),
    users: new Map(users.map((u) => [String(u._id), { name: u.name ?? null }])),
  };
};

// Newest first. With `latest=true`, only the newest entry of each listed entity.
const list = async (query: ListQuery) => {
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Number(query.limit) || ADMIN_AUDIT_DEFAULT_LIMIT;
  const skip = (page - 1) * limit;

  const filter: Record<string, unknown> = {};
  if (query.entityType) filter.entityType = query.entityType;
  if (query.entityId) {
    filter.entityId = { $in: [...new Set(parseIds(query.entityId))].map((id) => new Types.ObjectId(id)) };
  }

  let logs: AuditLogDoc[];
  let total: number;
  if (query.latest === 'true') {
    const grouped: PipelineStage[] = [
      { $match: filter },
      { $sort: NEWEST_FIRST },
      { $group: { _id: '$entityId', doc: { $first: '$$ROOT' } } },
      { $replaceRoot: { newRoot: '$doc' } },
    ];
    const [rows, counted] = await Promise.all([
      AuditLog.aggregate<AuditLogDoc>([...grouped, { $sort: NEWEST_FIRST }, { $skip: skip }, { $limit: limit }]),
      AuditLog.aggregate<{ n: number }>([...grouped, { $count: 'n' }]),
    ]);
    logs = rows;
    total = counted[0]?.n ?? 0;
  } else {
    [logs, total] = await Promise.all([
      AuditLog.find(filter).sort(NEWEST_FIRST).skip(skip).limit(limit).lean<AuditLogDoc[]>(),
      AuditLog.countDocuments(filter),
    ]);
  }

  const maps = await lookups(logs);
  return {
    meta: { page, limit, total, totalPage: Math.ceil(total / limit) },
    data: logs.map((l) => toAuditLogItem(l, maps)),
  };
};

export const adminAuditLogService = {
  list,
};
