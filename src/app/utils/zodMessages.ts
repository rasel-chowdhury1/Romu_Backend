import { z } from 'zod';

// Zod 4 changed the default error texts. The apps show and match the texts
// in our 400 responses, so these reproduce Zod 3's wording exactly
// (tests/validationShape.test.ts pins them). Schema-level messages
// (`{ message }`, requiredError) still win over these defaults.

type Issue = z.core.$ZodRawIssue;

// Zod 3's names for the received type.
const typeOf = (value: unknown): string => {
  if (value === undefined) return 'undefined';
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (value instanceof Date) return 'date';
  if (typeof value === 'number') return Number.isNaN(value) ? 'nan' : 'number';
  return typeof value;
};

const quoteList = (values: readonly unknown[]) => values.map((v) => `'${String(v)}'`).join(' | ');

const sizeMessage = (iss: Issue & { code: 'too_small' | 'too_big' }) => {
  const small = iss.code === 'too_small';
  const limit = small ? (iss as { minimum: number | bigint }).minimum : (iss as { maximum: number | bigint }).maximum;
  const exact = (iss as { exact?: boolean }).exact;
  const inclusive = (iss as { inclusive?: boolean }).inclusive !== false;
  const origin = (iss as { origin?: string }).origin;

  switch (origin) {
    case 'string':
      if (exact) return `String must contain exactly ${limit} character(s)`;
      return small
        ? `String must contain ${inclusive ? 'at least' : 'over'} ${limit} character(s)`
        : `String must contain ${inclusive ? 'at most' : 'under'} ${limit} character(s)`;
    case 'array':
    case 'set':
      if (exact) return `Array must contain exactly ${limit} element(s)`;
      return small
        ? `Array must contain ${inclusive ? 'at least' : 'more than'} ${limit} element(s)`
        : `Array must contain ${inclusive ? 'at most' : 'fewer than'} ${limit} element(s)`;
    case 'date': {
      const when = new Date(Number(limit));
      return small
        ? `Date must be ${inclusive ? 'greater than or equal to' : 'greater than'} ${when}`
        : `Date must be ${inclusive ? 'smaller than or equal to' : 'smaller than'} ${when}`;
    }
    default: // number, int, bigint
      if (exact) return `Number must be exactly ${limit}`;
      return small
        ? `Number must be ${inclusive ? 'greater than or equal to' : 'greater than'} ${limit}`
        : `Number must be ${inclusive ? 'less than or equal to' : 'less than'} ${limit}`;
  }
};

const FORMAT_MESSAGES: Record<string, string> = {
  email: 'Invalid email',
  url: 'Invalid url',
  uuid: 'Invalid uuid',
  datetime: 'Invalid datetime',
  date: 'Invalid date',
  time: 'Invalid time',
  regex: 'Invalid',
};

export const zod3Message = (iss: Issue): string | undefined => {
  switch (iss.code) {
    case 'invalid_type': {
      if (iss.input === undefined) return 'Required';
      const expected = (iss as { expected: string }).expected;
      if (expected === 'int') return 'Expected integer, received float';
      return `Expected ${expected}, received ${typeOf(iss.input)}`;
    }
    case 'invalid_value': {
      const values = (iss as { values: readonly unknown[] }).values;
      const kind = (iss as { inst?: { _zod?: { def?: { type?: string } } } }).inst?._zod?.def?.type;
      if (kind === 'literal' && values.length === 1) return `Invalid literal value, expected ${JSON.stringify(values[0])}`;
      return `Invalid enum value. Expected ${quoteList(values)}, received '${String(iss.input)}'`;
    }
    case 'too_small':
    case 'too_big':
      return sizeMessage(iss as Issue & { code: 'too_small' | 'too_big' });
    case 'invalid_format': {
      const format = (iss as { format: string }).format;
      if (format === 'starts_with') return `Invalid input: must start with "${(iss as { prefix?: string }).prefix}"`;
      if (format === 'ends_with') return `Invalid input: must end with "${(iss as { suffix?: string }).suffix}"`;
      if (format === 'includes') return `Invalid input: must include "${(iss as { includes?: string }).includes}"`;
      return FORMAT_MESSAGES[format] ?? 'Invalid';
    }
    case 'unrecognized_keys':
      return `Unrecognized key(s) in object: ${(iss as { keys: string[] }).keys.map((k) => `'${k}'`).join(', ')}`;
    case 'invalid_union': {
      const discriminator = (iss as { discriminator?: string }).discriminator;
      const options = (iss as { options?: readonly unknown[] }).options;
      if (discriminator && options) return `Invalid discriminator value. Expected ${quoteList(options)}`;
      return 'Invalid input';
    }
    case 'not_multiple_of':
      return `Number must be a multiple of ${(iss as { divisor: number }).divisor}`;
    default:
      return 'Invalid input';
  }
};

z.config({ customError: zod3Message });

// Zod 3's `required_error`: this message only when the value is missing;
// other problems (wrong type, …) keep their usual message.
export const requiredError = (message: string) => ({
  error: (iss: { input?: unknown }) => (iss.input === undefined ? message : undefined),
});
