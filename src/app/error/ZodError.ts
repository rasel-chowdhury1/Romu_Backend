import { ZodError } from 'zod';
import { TErrorSources, TGenericErrorResponse } from '../interface/error';

const handleZodError = (err: ZodError): TGenericErrorResponse => {
  // Same shape as with Zod 3: the last path segment and the message. An
  // unknown discriminator points at the discriminator field, as Zod 3 did.
  const errorSources: TErrorSources = err.issues.map((issue) => {
    const discriminator =
      issue.code === 'invalid_union' ? (issue as { discriminator?: string }).discriminator : undefined;
    const last = discriminator ?? issue.path[issue.path.length - 1];
    return {
      path: typeof last === 'symbol' ? String(last) : last,
      message: issue.message,
    };
  });

  const statusCode = 400;

  return {
    statusCode,
    message: 'Validation Error',
    errorSources,
  };
};

export default handleZodError;
