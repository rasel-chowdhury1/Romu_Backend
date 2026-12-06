import { once } from 'node:events';
import { Response } from 'express';
import { PipelineStage, Types } from 'mongoose';
import { CSV_BOM, csvRow, CsvValue } from '../../utils/csv';
import { logger } from '../../utils/logger';
import { AuditLog } from '../auditLog/auditLog.model';
import { AUDIT_ACTION } from '../auditLog/auditLog.constants';
import { auditLogService } from '../auditLog/auditLog.service';
import { TUser } from '../user/user.interface';
import { User } from '../user/user.model';
import { toAdminUserListRow } from './adminUsers.serializer';
import { buildUserQuery, ROW_PROJECTION, UserFilterQuery } from './adminUsers.service';
import { currentSubscriptionStages, SubscriptionFields } from './adminUsers.subscription';

// M6a: GET /admin/users/export.csv. The rows are the list's rows
// (toAdminUserListRow, an allow-list), so the file can't hold a field the
// list doesn't already serve: never passwords, tokens, push tokens,
// appAccountToken, social accounts or store transaction ids.

type Row = ReturnType<typeof toAdminUserListRow>;

export const USER_EXPORT_COLUMNS: { header: string; value: (r: Row) => CsvValue }[] = [
  { header: 'User ID', value: (r) => r.id },
  { header: 'Name', value: (r) => r.name },
  { header: 'Email', value: (r) => r.email },
  { header: 'Email verified', value: (r) => (r.emailVerifiedAt ? 'yes' : 'no') },
  { header: 'Account status', value: (r) => r.status },
  { header: 'Subscription status', value: (r) => r.subscriptionStatus },
  { header: 'Plan', value: (r) => r.plan },
  { header: 'Store', value: (r) => r.currentSubscription?.store },
  { header: 'Renews at', value: (r) => r.currentSubscription?.renewsAt },
  { header: 'Ends at', value: (r) => r.currentSubscription?.endsAt },
  { header: 'Trial ends at', value: (r) => r.currentSubscription?.trial?.endsAt },
  { header: 'Joined', value: (r) => r.createdAt },
  { header: 'Last active', value: (r) => r.lastActiveAt },
  { header: 'Country', value: (r) => r.country },
  { header: 'Language', value: (r) => r.language },
  { header: 'Timezone', value: (r) => r.timezone },
  { header: 'Total sessions', value: (r) => r.stats.totalSessions },
  { header: 'Total minutes', value: (r) => Math.round(r.stats.totalSeconds / 60) },
  { header: 'Current streak', value: (r) => r.stats.currentStreak },
  { header: 'Best streak', value: (r) => r.stats.bestStreak },
  { header: 'Blocked at', value: (r) => r.blockedAt },
];

const FILTER_KEYS = ['status', 'subscriptionStatus', 'plan', 'joined', 'sort'] as const;

// Only the known filter keys, for the audit entry (the route is strict anyway).
// The search term can be an email, so only `search: true` is kept (D4, owner
// 2026-12-06); entries written before that still hold `searchTerm`.
const auditFilters = (query: UserFilterQuery) => ({
  ...Object.fromEntries(FILTER_KEYS.filter((k) => query[k] !== undefined && query[k] !== '').map((k) => [k, query[k]])),
  ...(query.searchTerm?.trim() ? { search: true } : {}),
});

export const exportFilename = (now: Date) => `romu-users-${now.toISOString().slice(0, 10)}.csv`;

// Streams from a cursor (never the whole result in memory) and respects
// backpressure. Audit (D4) is fail-closed: the entry is written before any
// byte goes out (a failure is a normal JSON 500), then updated with the row
// count once the stream ends. That update is the one place an audit entry
// changes after it was written.
const exportUsers = async (query: UserFilterQuery, adminId: string, res: Response, now = new Date()) => {
  const { match, subMatch, sortStage } = buildUserQuery(query, now);
  const pipeline: PipelineStage[] = [{ $match: match }, sortStage, ROW_PROJECTION, ...currentSubscriptionStages(now)];
  if (Object.keys(subMatch).length) pipeline.push({ $match: subMatch });

  const exportId = new Types.ObjectId();
  await auditLogService.record(adminId, {
    entityType: 'export',
    entityId: exportId,
    action: AUDIT_ACTION.USERS_EXPORTED,
    entityName: 'Users',
    changes: { filters: auditFilters(query), rowCount: null, completed: false },
  });

  res.status(200);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${exportFilename(now)}"`);
  res.setHeader('Cache-Control', 'no-store');

  const cursor = User.aggregate<TUser & SubscriptionFields>(pipeline).allowDiskUse(true).cursor({ batchSize: 500 });
  let aborted = false;
  const onClose = () => {
    if (!res.writableFinished) {
      aborted = true;
      cursor.close().catch(() => undefined);
    }
  };
  res.on('close', onClose);

  const write = async (chunk: string) => {
    if (!res.write(chunk)) await Promise.race([once(res, 'drain'), once(res, 'close')]);
  };

  let rowCount = 0;
  let completed = false;
  try {
    await write(CSV_BOM + csvRow(USER_EXPORT_COLUMNS.map((c) => c.header)));
    for await (const doc of cursor) {
      if (aborted) break;
      const row = toAdminUserListRow(doc, now);
      await write(csvRow(USER_EXPORT_COLUMNS.map((c) => c.value(row))));
      rowCount += 1;
    }
    if (!aborted) {
      res.end();
      completed = true;
    }
  } catch (err) {
    // Headers are already sent: break the connection so the browser shows a
    // failed download instead of a file that looks complete.
    logger.error(`User CSV export ${exportId} failed: ${(err as Error)?.message}`);
    res.destroy(err as Error);
  } finally {
    res.off('close', onClose);
    await cursor.close().catch(() => undefined);
    await AuditLog.updateOne(
      { entityId: exportId },
      { $set: { 'changes.rowCount': rowCount, 'changes.completed': completed } },
    ).catch((err) => logger.error(`User CSV export ${exportId} audit update failed: ${(err as Error)?.message}`));
  }
};

export const adminUsersExportService = {
  exportUsers,
};
