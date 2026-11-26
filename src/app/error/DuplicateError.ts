/* eslint-disable @typescript-eslint/no-explicit-any */
import { TErrorSources, TGenericErrorResponse } from '../interface/error';

// MongoDB duplicate key (11000): a unique value is already taken → 409.
const handleDuplicateError = (err: any): TGenericErrorResponse => {
  const field = Object.keys(err?.keyValue ?? err?.keyPattern ?? {})[0] ?? '';

  const errorSources: TErrorSources = [
    {
      path: field,
      message: field ? `${field} is already in use` : 'Value is already in use',
    },
  ];

  return {
    statusCode: 409,
    message: 'Duplicate value',
    errorSources,
  };
};

export default handleDuplicateError;
