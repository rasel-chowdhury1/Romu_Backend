import { z } from 'zod';

const jws = z.string().min(20).max(20_000);
const purchaseToken = z.string().min(10).max(2_000);

const verifySchema = z.object({
  body: z.discriminatedUnion('store', [
    // StoreKit 2: Transaction.jwsRepresentation
    z.object({ store: z.literal('apple'), signedTransaction: jws }).strict(),
    z.object({ store: z.literal('google'), purchaseToken, productId: z.string().max(100).optional() }).strict(),
  ]),
});

const restoreSchema = z.object({
  body: z.discriminatedUnion('store', [
    z.object({ store: z.literal('apple'), signedTransactions: z.array(jws).max(20).optional() }).strict(),
    z.object({ store: z.literal('google'), purchaseTokens: z.array(purchaseToken).max(20).optional() }).strict(),
  ]),
});

export const billingValidation = {
  verifySchema,
  restoreSchema,
};
