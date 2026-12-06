import { once } from 'node:events';
import { Response } from 'express';
import { Types } from 'mongoose';
import { CSV_BOM, csvRow, CsvValue } from '../../utils/csv';
import { logger } from '../../utils/logger';
import { AuditLog } from '../auditLog/auditLog.model';
import { AUDIT_ACTION } from '../auditLog/auditLog.constants';
import { auditLogService } from '../auditLog/auditLog.service';
import { minorUnitDigits } from '../billing/money';
import { Payment } from '../payment/payment.model';
import { AdminPaymentRow, PaymentDoc, toAdminPaymentRow } from './adminPayments.serializer';
import { buildPaymentQuery, PAYMENT_SORT, PaymentFilterQuery, USER_LOOKUP } from './adminPayments.service';

// M6b: GET /admin/payments/export.csv. The rows are the list's rows
// (toAdminPaymentRow, an allow-list): never store transaction ids,
// subscription ids or tokens. Same streaming and audit rules as M6a
// (adminUsers.export.ts).

// Minor units → a decimal number in the currency's own digits (refund = -9.99).
export const toMajor = (minor: number, currency: string) => {
  const digits = minorUnitDigits(currency);
  return Number((minor / 10 ** digits).toFixed(digits));
};

export const PAYMENT_EXPORT_COLUMNS: { header: string; value: (r: AdminPaymentRow) => CsvValue }[] = [
  { header: 'Payment ID', value: (r) => r.id },
  { header: 'Date (UTC)', value: (r) => r.occurredAt },
  { header: 'Type', value: (r) => r.type },
  { header: 'Plan', value: (r) => r.plan },
  { header: 'Store', value: (r) => r.store },
  { header: 'Currency', value: (r) => r.currency },
  { header: 'Gross', value: (r) => toMajor(r.grossCents, r.currency) },
  { header: 'Est. store fee', value: (r) => toMajor(r.storeFeeCents, r.currency) },
  { header: 'Est. net', value: (r) => toMajor(r.netCents, r.currency) },
  { header: 'Country', value: (r) => r.country },
  { header: 'Customer email', value: (r) => r.customer.email },
  { header: 'Customer name', value: (r) => r.customer.name },
  { header: 'Deleted user', value: (r) => (r.customer.deleted ? 'yes' : 'no') },
];

// The search term is usually an email: only `search: true` is kept (D4).
const auditFilters = (query: PaymentFilterQuery) => ({
  ...(query.month ? { month: query.month } : {}),
  ...(query.store ? { store: query.store } : {}),
  ...(query.type ? { type: query.type } : {}),
  ...(query.searchTerm?.trim() ? { search: true } : {}),
});

export const paymentsExportFilename = (query: PaymentFilterQuery, now: Date) =>
  `romu-payments-${query.month ?? now.toISOString().slice(0, 10)}.csv`;

// Streams from a cursor with backpressure. Audit (D4) is fail-closed: the
// entry is written before any byte goes out, then updated with the row count
// once the stream ends.
const exportPayments = async (query: PaymentFilterQuery, adminId: string, res: Response, now = new Date()) => {
  const match = buildPaymentQuery(query);

  const exportId = new Types.ObjectId();
  await auditLogService.record(adminId, {
    entityType: 'export',
    entityId: exportId,
    action: AUDIT_ACTION.PAYMENTS_EXPORTED,
    entityName: 'Payments',
    changes: { filters: auditFilters(query), rowCount: null, completed: false },
  });

  res.status(200);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${paymentsExportFilename(query, now)}"`);
  res.setHeader('Cache-Control', 'no-store');

  const cursor = Payment.aggregate<PaymentDoc>([{ $match: match }, { $sort: PAYMENT_SORT }, USER_LOOKUP])
    .allowDiskUse(true)
    .cursor({ batchSize: 500 });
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
    await write(CSV_BOM + csvRow(PAYMENT_EXPORT_COLUMNS.map((c) => c.header)));
    for await (const doc of cursor) {
      if (aborted) break;
      const row = toAdminPaymentRow(doc);
      await write(csvRow(PAYMENT_EXPORT_COLUMNS.map((c) => c.value(row))));
      rowCount += 1;
    }
    if (!aborted) {
      res.end();
      completed = true;
    }
  } catch (err) {
    // Headers are already sent: break the connection so the browser shows a
    // failed download instead of a file that looks complete.
    logger.error(`Payments CSV export ${exportId} failed: ${(err as Error)?.message}`);
    res.destroy(err as Error);
  } finally {
    res.off('close', onClose);
    await cursor.close().catch(() => undefined);
    await AuditLog.updateOne(
      { entityId: exportId },
      { $set: { 'changes.rowCount': rowCount, 'changes.completed': completed } },
    ).catch((err) => logger.error(`Payments CSV export ${exportId} audit update failed: ${(err as Error)?.message}`));
  }
};

export const adminPaymentsExportService = {
  exportPayments,
};
