export const PAYMENT_TYPES = ['new', 'renewal', 'refund'] as const;

export type PaymentType = (typeof PAYMENT_TYPES)[number];
