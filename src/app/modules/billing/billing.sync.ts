import mongoose, { ClientSession, Types } from 'mongoose';
import { logger } from '../../utils/logger';
import { Subscription } from '../subscription/subscription.model';
import { SUBSCRIPTION_STATUS } from '../subscription/subscription.constants';
import { Payment } from '../payment/payment.model';
import { User } from '../user/user.model';
import { StoreState } from './billing.mapping';
import { splitStoreFee } from './money';

type Id = Types.ObjectId | string;

// Why a purchase can't be linked to the requesting user.
export type OwnershipProblem = 'other_account' | 'not_linked';

export class PurchaseOwnershipError extends Error {
  constructor(readonly reason: OwnershipProblem) {
    super(
      reason === 'other_account'
        ? 'This purchase belongs to another Romù account'
        : 'This purchase was not made from this Romù account',
    );
  }
}

// claim: the app (verify / restore) for `userId`; the purchase must be theirs.
// store: a store notification; link to whoever the purchase points at.
export type SyncMode = { kind: 'claim'; userId: Id } | { kind: 'store' };

const LIVE = [SUBSCRIPTION_STATUS.TRIAL, SUBSCRIPTION_STATUS.ACTIVE, SUBSCRIPTION_STATUS.CANCELLED];

// Who owns the purchase. Its token is the user's own appAccountToken. A
// token whose user no longer exists (account deleted) may be re-linked by
// the person restoring it; a token of another live account never is.
const resolveOwner = async (
  state: StoreState,
  existingUserId: Types.ObjectId | null,
  mode: SyncMode,
  session: ClientSession,
): Promise<Types.ObjectId | null> => {
  const tokenOwner = state.appAccountToken
    ? await User.findOne({ appAccountToken: state.appAccountToken }).select('_id').session(session).lean()
    : null;

  if (mode.kind === 'store') return existingUserId ?? tokenOwner?._id ?? null;

  const me = String(mode.userId);
  if (!state.appAccountToken) throw new PurchaseOwnershipError('not_linked');
  if (tokenOwner && String(tokenOwner._id) !== me) throw new PurchaseOwnershipError('other_account');
  if (existingUserId && String(existingUserId) !== me) {
    // Linked to someone else who still exists: refuse.
    if (await User.exists({ _id: existingUserId }).session(session)) throw new PurchaseOwnershipError('other_account');
  }
  return new Types.ObjectId(me);
};

const insertPaymentOnce = async (
  doc: Record<string, unknown> & { storeTransactionId: string },
  session: ClientSession,
) => {
  if (await Payment.exists({ storeTransactionId: doc.storeTransactionId }).session(session)) return false;
  await Payment.create([doc], { session });
  return true;
};

export interface SyncResult {
  subscriptionId: Types.ObjectId;
  userId: Types.ObjectId | null;
  paymentsAdded: number;
}

// ⚛ Upsert the subscription (by originalTransactionId) and append its
// payments. Idempotent: replaying the same state changes nothing, and the
// order states arrive in doesn't matter because each state is the store's
// current truth and payments are unique per store transaction.
export const applyStoreState = async (
  state: StoreState,
  mode: SyncMode,
  { now = new Date(), session: outer }: { now?: Date; session?: ClientSession } = {},
): Promise<SyncResult> => {
  const run = async (session: ClientSession): Promise<SyncResult> => {
    const existing = await Subscription.findOne({ originalTransactionId: state.originalTransactionId }).session(session);
    const userId = await resolveOwner(state, existing?.userId ?? null, mode, session);

    const stillEntitled = (LIVE as readonly string[]).includes(state.status);
    const cancelledAt = state.autoRenew
      ? null
      : stillEntitled
        ? (existing?.cancelledAt ?? now)
        : (existing?.cancelledAt ?? null);

    const sub = await Subscription.findOneAndUpdate(
      { originalTransactionId: state.originalTransactionId },
      {
        $set: {
          userId,
          plan: state.plan,
          store: state.store,
          status: state.status,
          autoRenew: state.autoRenew,
          trialEndsAt: state.trialEndsAt ?? existing?.trialEndsAt ?? null,
          currentPeriodEnd: state.currentPeriodEnd,
          startedAt: existing?.startedAt ?? state.startedAt,
          cancelledAt,
          environment: state.environment,
          productId: state.productId,
          appAccountToken: state.appAccountToken,
          lastSyncedAt: now,
        },
      },
      { upsert: true, new: true, session, runValidators: true },
    );

    // Google: a resubscribe / plan change replaces the earlier token.
    if (state.supersedes && state.supersedes !== state.originalTransactionId) {
      await Subscription.updateOne(
        { originalTransactionId: state.supersedes, status: { $ne: SUBSCRIPTION_STATUS.REFUNDED } },
        { $set: { status: SUBSCRIPTION_STATUS.EXPIRED, autoRenew: false, lastSyncedAt: now } },
        { session },
      );
    }

    const customerEmail = userId
      ? (await User.findById(userId).select('email').session(session).lean())?.email
      : undefined;
    const base = {
      subscriptionId: sub._id,
      userId,
      customerEmail,
      store: state.store,
      plan: state.plan,
      environment: state.environment,
    };

    let paymentsAdded = 0;
    // The first paid charge of a subscription is `new` (a trial converting
    // counts as new); later ones are renewals. Charges can arrive out of
    // order (a late notification, a restore backfilling history): an earlier
    // charge takes `new` and the one that had it becomes a renewal. Only the
    // type changes; amounts are never rewritten.
    for (const charge of [...state.charges].sort((a, b) => +a.occurredAt - +b.occurredAt)) {
      if (await Payment.exists({ storeTransactionId: charge.storeTransactionId }).session(session)) continue;
      const earlier = await Payment.exists({
        subscriptionId: sub._id,
        type: { $ne: 'refund' },
        occurredAt: { $lte: charge.occurredAt },
      }).session(session);
      if (!earlier) {
        await Payment.updateMany(
          { subscriptionId: sub._id, type: 'new' },
          { $set: { type: 'renewal' } },
          { session },
        );
      }
      const added = await insertPaymentOnce(
        {
          ...base,
          storeTransactionId: charge.storeTransactionId,
          type: earlier ? 'renewal' : 'new',
          ...splitStoreFee(charge.grossCents),
          currency: charge.currency,
          country: charge.country,
          occurredAt: charge.occurredAt,
        },
        session,
      );
      if (added) paymentsAdded++;
    }

    // Refunds mirror the refunded charge with negative amounts.
    for (const refund of state.refunds) {
      const original = await Payment.findOne({ storeTransactionId: refund.storeTransactionId }).session(session).lean();
      if (!original) {
        logger.warn(`Refund for unknown charge ${refund.storeTransactionId} (${state.store}); no payment row to reverse`);
        continue;
      }
      const added = await insertPaymentOnce(
        {
          ...base,
          storeTransactionId: `${refund.storeTransactionId}:refund`,
          type: 'refund',
          plan: original.plan,
          ...splitStoreFee(-Math.abs(original.grossCents)),
          currency: original.currency,
          country: original.country,
          occurredAt: refund.occurredAt,
        },
        session,
      );
      if (added) paymentsAdded++;
    }

    return { subscriptionId: sub._id, userId, paymentsAdded };
  };

  return outer ? run(outer) : mongoose.connection.transaction(run);
};
