import { MulterError } from 'multer';
import { TErrorSources, TGenericErrorResponse } from '../interface/error';

const handleMulterError = (err: MulterError): TGenericErrorResponse => {
  let errorSources: TErrorSources = [
    { path: '', message: 'File upload error' },
  ];

  switch (err.code) {
    case 'LIMIT_FILE_SIZE':
      return {
        statusCode: 413,
        message: 'The file is too large',
        errorSources: [{ path: err.field ?? 'file', message: 'The file is larger than this upload allows' }],
      };
    case 'LIMIT_UNEXPECTED_FILE':
      errorSources = [
        { path: 'file', message: 'Too many files uploaded. Only one allowed.' },
      ];
      break;
    default:
      errorSources = [{ path: 'file', message: err.message }];
      break;
  }

  const statusCode = 400;
  return {
    statusCode,
    message: 'File upload validation error',
    errorSources,
  };
};

export default handleMulterError;
