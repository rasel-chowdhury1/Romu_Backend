import httpStatus from 'http-status';
import AppError from '../../error/AppError';
import catchAsync from '../../utils/catchAsync';
import sendResponse from '../../utils/sendResponse';
import { resolveContentLanguage } from '../../utils/language';
import { settingsService } from '../setting/settting.service';
import { SettingKey } from '../setting/setting.model';
import { helpService } from './help.service';

const LEGAL_KEYS: Record<string, SettingKey> = {
  privacy: 'privacyPolicy',
  terms: 'termsAndConditions',
};

// Public (also shown before sign-in). Language: ?lang, then Accept-Language,
// then English; the response says which language was served.
const getHelp = catchAsync(async (req, res) => {
  const language = resolveContentLanguage(req.query.lang, req.headers['accept-language']);
  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Help fetched successfully',
    data: helpService.getHelp(language),
  });
});

const getLegal = catchAsync(async (req, res) => {
  const language = resolveContentLanguage(req.query.lang, req.headers['accept-language']);
  const result = await settingsService.getDocument(LEGAL_KEYS[req.params.type], language);
  if (!result) throw new AppError(httpStatus.NOT_FOUND, 'Document not published yet');

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: 'Document fetched successfully',
    data: {
      type: req.params.type,
      language: result.language,
      content: result.document.content,
      updatedAt: result.document.updatedAt,
    },
  });
});

export const helpController = {
  getHelp,
  getLegal,
};
